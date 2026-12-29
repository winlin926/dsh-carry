package com.winlin926.dshcarry.net

import kotlin.coroutines.EmptyCoroutineContext
import kotlin.coroutines.resume
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withTimeoutOrNull

/**
 * Hard-deadline LAN liveness probe for the launch fast path. Uses the same discovery endpoint as
 * HostProbeClient, but owns its socket so the budget cancels an unreachable LAN route
 * instead of delaying the public fallback.
 */
internal object LanFastProbe {
    suspend fun probe(rawOrigin: String, timeoutMs: Long = 200L): ProbeResult {
        val origin = HostUrlPolicy.normalizeHostOrigin(rawOrigin) ?: return ProbeResult.OFFLINE
        val bounded = timeoutMs.coerceIn(1L, Int.MAX_VALUE.toLong()).toInt()
        return executeWithDeadline(HttpProbeCall(origin, bounded, bounded), timeoutMs)
    }

    internal suspend fun executeWithDeadline(
        call: ProbeCall,
        timeoutMs: Long,
        dispatcher: CoroutineDispatcher = Dispatchers.IO,
    ): ProbeResult = withTimeoutOrNull(timeoutMs) {
        suspendCancellableCoroutine { result ->
            result.invokeOnCancellation {
                dispatcher.dispatch(EmptyCoroutineContext) { call.cancel() }
            }
            dispatcher.dispatch(EmptyCoroutineContext) {
                val outcome = try {
                    call.execute()
                } catch (_: Exception) {
                    ProbeResult.UNKNOWN
                }
                if (result.isActive) result.resume(outcome)
            }
        }
    } ?: ProbeResult.UNKNOWN

    /**
     * Probes all [candidates] in parallel and returns the first candidate that matches
     * [expectedFingerprint] and passes [verify]. Cancels remaining probes immediately on win.
     */
    suspend fun probeParallel(
        candidates: List<String>,
        expectedFingerprint: String?,
        budgetMs: Long = 1_000L,
        nowMs: () -> Long = { System.nanoTime() / 1_000_000L },
        probeFn: suspend (String, Long) -> ProbeResult = LanFastProbe::probe,
        verify: suspend (String) -> Boolean = { true },
    ): ParallelProbeMatch? {
        val budgets = candidates.mapNotNull(HostUrlPolicy::normalizeHostOrigin).associateWith { budgetMs }
        if (budgets.isEmpty()) return null
        val probes = LanPrefetcher(nowMs = nowMs, probeFn = probeFn)
        return probes.probeNow(budgets).awaitFirstMatch(expectedFingerprint, verify = verify)
    }

    /**
     * First-scan race for a unified QR: probes the private LAN hint and the public origin
     * concurrently and returns the faster reachable pairing URL, with no user prompt.
     */
    suspend fun racePairing(
        link: HostUrlPolicy.PairingUrl,
        budgetMs: Long = 450L,
        probeFn: suspend (String, Long) -> ProbeResult = LanFastProbe::probe,
    ): PairingRaceWinner {
        val original = PairingRaceWinner(link.url, null, false, null)
        if (link.pairToken == null || link.lanHints.isEmpty()) return original
        val match = probeParallel(
            candidates = link.lanHints + link.origin,
            expectedFingerprint = link.fingerprint,
            budgetMs = budgetMs,
            probeFn = probeFn,
        ) ?: return original
        val lanUrl = HostUrlPolicy.lanPairingUrl(link, match.origin)
        // A multi-NIC LAN-only QR has no public credential to redeem.
        val publicEntry = link.origin.startsWith("https://")
        return PairingRaceWinner(
            url = lanUrl ?: link.url,
            hostOrigin = if (publicEntry) link.origin else match.origin,
            lanWon = lanUrl != null && publicEntry,
            fingerprint = match.result.fingerprint,
        )
    }
}

/** Result of one candidate in a parallel LAN probe. */
internal data class ParallelProbeMatch(
    val origin: String,
    val result: ProbeResult,
    val elapsedMs: Long,
)

/** Outcome of the first-scan LAN vs public race. */
internal data class PairingRaceWinner(
    val url: String,
    val hostOrigin: String?,
    val lanWon: Boolean,
    val fingerprint: String?,
)

/** Single-owner handle to an in-flight or recently completed parallel multi-candidate LAN prefetch. */
internal class ParallelPrefetchHandle(
    private val scope: CoroutineScope,
    val budgets: Map<String, Long>,
    private val results: Channel<ParallelProbeMatch>,
    private val job: Job,
    nowMs: () -> Long,
) {
    @Volatile var completedAtMs: Long? = null
        private set

    init {
        job.invokeOnCompletion {
            completedAtMs = nowMs()
            results.close()
        }
    }

    suspend fun awaitFirstMatch(
        expectedFingerprint: String?,
        verify: suspend (String) -> Boolean = { true },
    ): ParallelProbeMatch? = awaitVerified(
        check = { item ->
            item.takeIf { (expectedFingerprint == null || it.result.matches(expectedFingerprint)) && verify(it.origin) }
        },
        accept = { true },
    )

    /** Each online address can start its own read-only checks immediately. Only the caller
     * activates a result, so competing checks never install credentials or select two routes. */
    suspend fun <T : Any> awaitVerified(
        check: suspend (ParallelProbeMatch) -> T?,
        defer: (T) -> Boolean = { false },
        accept: (T) -> Boolean,
    ): T? {
        val verified = Channel<T>(budgets.size)
        val producer = scope.launch {
            for (item in results) {
                launch {
                    try {
                        check(item)?.let { verified.trySend(it) }
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (_: Exception) {
                        // A failed authorization affects only this candidate.
                    }
                }
            }
        }
        producer.invokeOnCompletion { verified.close() }
        try {
            val deferred = mutableListOf<T>()
            for (result in verified) {
                currentCoroutineContext().ensureActive()
                if (defer(result)) deferred.add(result)
                else if (accept(result)) return result
            }
            currentCoroutineContext().ensureActive()
            return deferred.firstOrNull(accept)
        } finally {
            producer.cancel()
            cancel()
        }
    }

    fun cancel() = job.cancel()
}

/**
 * Pure-JVM LAN prefetch coordinator with a single atomic slot so LaunchRouterActivity can overlap
 * parallel LAN liveness checks with Activity launch and GeckoRuntime initialization.
 */
internal class LanPrefetcher(
    dispatcher: CoroutineDispatcher = Dispatchers.IO,
    private val nowMs: () -> Long = { System.nanoTime() / 1_000_000L },
    val probeFn: suspend (String, Long) -> ProbeResult,
) {
    companion object {
        val shared = LanPrefetcher(probeFn = LanFastProbe::probe)
    }

    private val scope = CoroutineScope(SupervisorJob() + dispatcher)
    private var prefetched: Pair<String, ParallelPrefetchHandle>? = null

    @Synchronized
    fun startCandidates(hostOrigin: String, budgets: Map<String, Long>) {
        prefetched?.second?.cancel()
        prefetched = hostOrigin to probeNow(budgets)
    }

    /** A retry owns its probes directly and cannot displace another launch's prefetch. */
    fun probeNow(budgets: Map<String, Long>): ParallelPrefetchHandle {
        val results = Channel<ParallelProbeMatch>(budgets.size)
        val job = scope.launch {
            val started = nowMs()
            fun elapsed() = (nowMs() - started).coerceAtLeast(0L)
            for ((candidate, budgetMs) in budgets) launch {
                try {
                    val first = probeFn(candidate, budgetMs)
                    val remaining = budgetMs - elapsed()
                    val result = if (first.outcome == ProbeOutcome.UNKNOWN && remaining > 0)
                        probeFn(candidate, remaining) else first
                    if (result.online) results.trySend(ParallelProbeMatch(candidate, result, elapsed()))
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    // An unavailable interface cannot rule out another address.
                }
            }
        }
        return ParallelPrefetchHandle(scope, budgets, results, job, nowMs)
    }

    @Synchronized
    fun consumeCandidates(
        hostOrigin: String,
        budgets: Map<String, Long>,
        maxAgeMs: Long = 3_000L,
    ): ParallelPrefetchHandle? {
        val (host, handle) = prefetched ?: return null
        prefetched = null
        if (host == hostOrigin && handle.budgets == budgets &&
            handle.completedAtMs?.let { nowMs() - it > maxAgeMs } != true) return handle
        handle.cancel()
        return null
    }
}
