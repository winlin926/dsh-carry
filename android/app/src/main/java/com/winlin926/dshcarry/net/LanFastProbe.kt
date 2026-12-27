package com.winlin926.dshcarry.net

import java.util.concurrent.atomic.AtomicInteger
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Hard-deadline LAN liveness probe for the launch fast path. Uses the same discovery endpoint as
 * HostProbeClient, but owns its socket so the budget cancels an unreachable LAN route
 * instead of delaying the public fallback.
 */
internal object LanFastProbe {
    suspend fun probe(rawOrigin: String, timeoutMs: Long = 200L): ProbeResult {
        val origin = HostUrlPolicy.normalizeHostOrigin(rawOrigin) ?: return ProbeResult.OFFLINE
        val budget = timeoutMs.coerceIn(1L, 2_000L)
        return withContext(Dispatchers.IO) {
            val call = HttpProbeCall(origin, budget.toInt(), budget.toInt())
            val timer = CoroutineScope(Dispatchers.Default).launch {
                delay(budget)
                call.cancel()
            }
            try {
                call.execute()
            } finally {
                timer.cancel()
            }
        }
    }

    /**
     * Probes all [candidates] in parallel and returns the first candidate that matches
     * [expectedFingerprint] and passes [verify]. Cancels remaining probes immediately on win.
     * A verified candidate that [prefer] rejects is only returned after every preferred candidate
     * settled without winning, so a LAN entry is not displaced by a public fallback that answered first.
     */
    suspend fun probeParallel(
        candidates: List<String>,
        expectedFingerprint: String?,
        budgetMs: Long = 1_000L,
        nowMs: () -> Long = { System.nanoTime() / 1_000_000L },
        probeFn: suspend (String, Long) -> ProbeResult = LanFastProbe::probe,
        prefer: (String) -> Boolean = { true },
        verify: suspend (String) -> Boolean = { true },
    ): ParallelProbeMatch? {
        val normalized = candidates.mapNotNull { HostUrlPolicy.normalizeHostOrigin(it) }.distinct()
        if (normalized.isEmpty()) return null
        val probes = LanPrefetcher(nowMs = nowMs, probeFn = probeFn)
        return probes.probeNow(normalized, budgetMs).awaitFirstMatch(expectedFingerprint, prefer, verify)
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

    internal suspend fun probeWithSingleRetry(
        origin: String,
        budgetMs: Long,
        startedAtMs: Long,
        nowMs: () -> Long,
        probeFn: suspend (String, Long) -> ProbeResult,
    ): ProbeResult {
        val firstBudget = (budgetMs * 2L / 3L).coerceAtLeast(1L)
        val first = probeFn(origin, firstBudget)
        val elapsedAfterFirst = (nowMs() - startedAtMs).coerceAtLeast(0L)
        val remaining = budgetMs - elapsedAfterFirst
        return if (first.outcome == ProbeOutcome.UNKNOWN && remaining > 0L) {
            probeFn(origin, remaining)
        } else {
            first
        }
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

/** Result of an early LAN liveness prefetch started during launch routing. */
internal data class PrefetchSnapshot(
    val hostOrigin: String,
    val lanTarget: String,
    val result: ProbeResult,
    val elapsedMs: Long,
)

/** Single-owner handle to an in-flight or recently completed single-target LAN prefetch. */
internal class PrefetchHandle internal constructor(
    private val slot: LanPrefetcher.Slot,
) {
    suspend fun await(): PrefetchSnapshot = slot.deferred.await()

    fun cancel() {
        slot.cancel()
    }
}

/** Single-owner handle to an in-flight or recently completed parallel multi-candidate LAN prefetch. */
internal class ParallelPrefetchHandle internal constructor(
    private val slot: LanPrefetcher.Slot,
) {
    /**
     * Streams candidate completions as they arrive without waiting for slower NICs.
     * Cancels all remaining in-flight probes as soon as one candidate matches [expectedFingerprint]
     * and passes [verify].
     */
    suspend fun awaitFirstMatch(
        expectedFingerprint: String?,
        prefer: (String) -> Boolean = { true },
        verify: suspend (String) -> Boolean = { true },
    ): ParallelProbeMatch? {
        // A fast discovery can still have a slow cookie lookup or authenticated ping.
        // Do not serialize checks, or join a losing blocking HTTP call on the launch path.
        val checks = CoroutineScope(SupervisorJob() + Dispatchers.IO)
        val verified = Channel<ParallelProbeMatch>(slot.candidates.size)
        val producer = checks.launch {
            for (item in slot.results) {
                if (expectedFingerprint != null && !item.result.matches(expectedFingerprint)) continue
                if (!item.result.online) continue
                launch {
                    try {
                        if (verify(item.origin)) verified.trySend(item)
                    } catch (cancelled: CancellationException) {
                        throw cancelled
                    } catch (_: Exception) {
                        // A failed authorization affects only this candidate.
                    }
                }
            }
        }
        producer.invokeOnCompletion { verified.close() }
        var deferred: ParallelProbeMatch? = null
        return try {
            for (item in verified) {
                if (prefer(item.origin)) return item
                if (deferred == null) deferred = item
            }
            deferred
        } finally {
            checks.cancel()
            slot.cancel()
        }
    }

    fun cancel() {
        slot.cancel()
    }
}

/**
 * Pure-JVM LAN prefetch coordinator with a single atomic slot so LaunchRouterActivity can overlap
 * parallel LAN liveness checks with Activity launch and GeckoRuntime initialization.
 */
internal class LanPrefetcher(
    dispatcher: CoroutineDispatcher = Dispatchers.IO,
    private val nowMs: () -> Long = { System.nanoTime() / 1_000_000L },
    private val probeFn: suspend (String, Long) -> ProbeResult,
) {
    internal class Slot(
        val hostOrigin: String,
        val candidates: List<String>,
        val deferred: CompletableDeferred<PrefetchSnapshot>,
        val results: Channel<ParallelProbeMatch>,
    ) {
        @Volatile
        lateinit var job: Job

        @Volatile
        var completedAtMs: Long? = null

        fun cancel() {
            if (::job.isInitialized) job.cancel()
            deferred.cancel()
            results.close()
        }
    }

    private val scope = CoroutineScope(SupervisorJob() + dispatcher)
    private val slotLock = Any()
    private var activeSlot: Slot? = null

    private fun normalize(raw: String): String = HostUrlPolicy.normalizeHostOrigin(raw) ?: raw.trim()

    fun start(hostOrigin: String, lanTarget: String, budgetMs: Long = 1_000L) {
        startCandidates(hostOrigin, listOf(lanTarget), budgetMs = budgetMs)
    }

    fun startCandidates(hostOrigin: String, lanTargets: List<String>, budgetMs: Long = 1_000L) {
        val normHost = normalize(hostOrigin)
        val normalized = lanTargets.map { normalize(it) }.filter { it.isNotEmpty() }.distinct()
        if (normHost.isEmpty() || normalized.isEmpty()) return
        synchronized(slotLock) {
            activeSlot?.cancel()
            val slot = createSlot(normHost, normalized, budgetMs)
            activeSlot = slot
            slot.job.start()
        }
    }

    /** A retry owns its probes directly and cannot displace another launch's prefetch. */
    fun probeNow(candidates: List<String>, budgetMs: Long): ParallelPrefetchHandle {
        val slot = createSlot(candidates.first(), candidates, budgetMs)
        slot.job.start()
        return ParallelPrefetchHandle(slot)
    }

    private fun createSlot(normHost: String, normalized: List<String>, budgetMs: Long): Slot {
        val budget = budgetMs.coerceAtLeast(1L)
        val channel = Channel<ParallelProbeMatch>(capacity = normalized.size)
        val slot = Slot(normHost, normalized, CompletableDeferred(), channel)
        slot.job = scope.launch(start = CoroutineStart.LAZY) {
            val started = nowMs()
            val remaining = AtomicInteger(normalized.size)
            val firstWinner = AtomicInteger(0)
            for (candidate in normalized) {
                launch {
                    try {
                        val result = LanFastProbe.probeWithSingleRetry(
                            origin = candidate,
                            budgetMs = budget,
                            startedAtMs = started,
                            nowMs = nowMs,
                            probeFn = probeFn,
                        )
                        val elapsed = (nowMs() - started).coerceAtLeast(0L)
                        channel.trySend(ParallelProbeMatch(candidate, result, elapsed))
                        if (normalized.size == 1) {
                            slot.completedAtMs = nowMs()
                            slot.deferred.complete(PrefetchSnapshot(normHost, candidate, result, elapsed))
                        } else if (result.online && firstWinner.compareAndSet(0, 1)) {
                            slot.deferred.complete(PrefetchSnapshot(normHost, candidate, result, elapsed))
                        }
                    } catch (ce: CancellationException) {
                        if (normalized.size == 1) slot.deferred.cancel(ce)
                        throw ce
                    } catch (_: Throwable) {
                        val elapsed = (nowMs() - started).coerceAtLeast(0L)
                        channel.trySend(ParallelProbeMatch(candidate, ProbeResult.UNKNOWN, elapsed))
                        if (normalized.size == 1) {
                            slot.completedAtMs = nowMs()
                            slot.deferred.complete(PrefetchSnapshot(normHost, candidate, ProbeResult.UNKNOWN, elapsed))
                        }
                    } finally {
                        if (remaining.decrementAndGet() == 0) {
                            slot.completedAtMs = nowMs()
                            channel.close()
                            if (!slot.deferred.isCompleted) {
                                val elapsed = (nowMs() - started).coerceAtLeast(0L)
                                slot.deferred.complete(
                                    PrefetchSnapshot(normHost, normalized.first(), ProbeResult.OFFLINE, elapsed),
                                )
                            }
                        }
                    }
                }
            }
        }
        return slot
    }

    fun consume(hostOrigin: String, lanTarget: String, maxAgeMs: Long = 3_000L): PrefetchHandle? {
        val normHost = normalize(hostOrigin)
        val normLan = normalize(lanTarget)
        synchronized(slotLock) {
            val slot = activeSlot ?: return null
            if (slot.hostOrigin != normHost || slot.candidates != listOf(normLan)) {
                activeSlot = null
                slot.cancel()
                return null
            }
            val doneAt = slot.completedAtMs
            if (doneAt != null && (nowMs() - doneAt) > maxAgeMs) {
                activeSlot = null
                return null
            }
            activeSlot = null
            return PrefetchHandle(slot)
        }
    }

    fun consumeCandidates(
        hostOrigin: String,
        lanTargets: List<String>,
        maxAgeMs: Long = 3_000L,
    ): ParallelPrefetchHandle? {
        val normHost = normalize(hostOrigin)
        val normalized = lanTargets.map { normalize(it) }.filter { it.isNotEmpty() }.distinct()
        synchronized(slotLock) {
            val slot = activeSlot ?: return null
            if (slot.hostOrigin != normHost || slot.candidates != normalized) {
                activeSlot = null
                slot.cancel()
                return null
            }
            val doneAt = slot.completedAtMs
            if (doneAt != null && (nowMs() - doneAt) > maxAgeMs) {
                activeSlot = null
                return null
            }
            activeSlot = null
            return ParallelPrefetchHandle(slot)
        }
    }

    fun clear() {
        synchronized(slotLock) {
            val slot = activeSlot ?: return
            activeSlot = null
            slot.cancel()
        }
    }
}

internal object LanPrefetch {
    private val delegate = LanPrefetcher(probeFn = LanFastProbe::probe)

    fun start(hostOrigin: String, lanTarget: String, budgetMs: Long = 1_000L) {
        delegate.start(hostOrigin, lanTarget, budgetMs)
    }

    fun startCandidates(hostOrigin: String, lanTargets: List<String>, budgetMs: Long = 1_000L) {
        delegate.startCandidates(hostOrigin, lanTargets, budgetMs)
    }

    fun consume(hostOrigin: String, lanTarget: String, maxAgeMs: Long = 3_000L): PrefetchHandle? =
        delegate.consume(hostOrigin, lanTarget, maxAgeMs)

    fun consumeCandidates(
        hostOrigin: String,
        lanTargets: List<String>,
        maxAgeMs: Long = 3_000L,
    ): ParallelPrefetchHandle? = delegate.consumeCandidates(hostOrigin, lanTargets, maxAgeMs)

    fun clear() {
        delegate.clear()
    }
}
