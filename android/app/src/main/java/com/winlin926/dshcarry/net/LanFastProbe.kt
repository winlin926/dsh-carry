package com.winlin926.dshcarry.net

import android.util.Log
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Hard-deadline LAN liveness probe for the launch fast path. Uses the same discovery endpoint as
 * HostProbeClient, but owns its socket so the budget cancels an unreachable LAN route
 * instead of delaying the public fallback.
 */
internal object LanFastProbe {
    private const val TAG = "DshCarryLanProbe"

    suspend fun probe(rawOrigin: String, timeoutMs: Long = 200L): ProbeResult {
        val origin = HostUrlPolicy.normalizeHostOrigin(rawOrigin) ?: return ProbeResult.OFFLINE
        val budget = timeoutMs.coerceIn(1L, 2_000L)
        return withContext(Dispatchers.IO) {
            val active = AtomicReference<HttpURLConnection?>(null)
            val timer = CoroutineScope(Dispatchers.Default).launch {
                delay(budget)
                runCatching { active.get()?.disconnect() }
            }
            try {
                val connection = URL("$origin/.well-known/dsh-remote").openConnection() as? HttpURLConnection
                    ?: return@withContext ProbeResult.OFFLINE
                active.set(connection)
                connection.connectTimeout = budget.toInt()
                connection.readTimeout = budget.toInt()
                connection.instanceFollowRedirects = false
                connection.useCaches = false
                connection.requestMethod = "GET"
                connection.setRequestProperty("Accept", "application/json")
                val started = System.nanoTime()
                val code = connection.responseCode
                val elapsed = ((System.nanoTime() - started + 500_000L) / 1_000_000L).coerceAtLeast(0L)
                if (code in 200..299) ProbeResult(online = true, latencyMs = elapsed) else ProbeResult.OFFLINE
            } catch (error: Exception) {
                Log.w(TAG, "LAN probe failed for " + origin, error)
                ProbeResult.UNKNOWN
            } finally {
                timer.cancel()
                runCatching { active.getAndSet(null)?.disconnect() }
            }
        }
    }
}

/** Result of an early LAN liveness prefetch started during launch routing. */
internal data class PrefetchSnapshot(
    val hostOrigin: String,
    val lanTarget: String,
    val result: ProbeResult,
    val elapsedMs: Long,
)

/** Single-owner handle to an in-flight or recently completed LAN prefetch. */
internal class PrefetchHandle internal constructor(
    private val slot: LanPrefetcher.Slot,
) {
    suspend fun await(): PrefetchSnapshot = slot.deferred.await()

    fun cancel() {
        slot.job.cancel()
        slot.deferred.cancel()
    }
}

/**
 * Pure-JVM LAN prefetch coordinator with a single atomic slot so LaunchRouterActivity can overlap
 * the LAN liveness check with Activity launch and GeckoRuntime initialization.
 */
internal class LanPrefetcher(
    dispatcher: CoroutineDispatcher = Dispatchers.IO,
    private val nowMs: () -> Long = { System.nanoTime() / 1_000_000L },
    private val probeFn: suspend (String, Long) -> ProbeResult,
) {
    internal class Slot(
        val hostOrigin: String,
        val lanTarget: String,
        val deferred: CompletableDeferred<PrefetchSnapshot>,
    ) {
        @Volatile
        lateinit var job: Job

        @Volatile
        var completedAtMs: Long? = null
    }

    private val scope = CoroutineScope(SupervisorJob() + dispatcher)
    private val slotLock = Any()
    private var activeSlot: Slot? = null

    private fun normalize(raw: String): String = HostUrlPolicy.normalizeHostOrigin(raw) ?: raw.trim()

    fun start(hostOrigin: String, lanTarget: String, budgetMs: Long = 1_000L) {
        val normHost = normalize(hostOrigin)
        val normLan = normalize(lanTarget)
        if (normHost.isEmpty() || normLan.isEmpty()) return
        val budget = budgetMs.coerceAtLeast(1L)
        synchronized(slotLock) {
            activeSlot?.let { previous ->
                previous.job.cancel()
                previous.deferred.cancel()
            }
            val slot = Slot(normHost, normLan, CompletableDeferred())
            activeSlot = slot
            slot.job = scope.launch(start = CoroutineStart.LAZY) {
                val started = nowMs()
                try {
                    val firstBudget = (budget * 2L / 3L).coerceAtLeast(1L)
                    val first = probeFn(normLan, firstBudget)
                    val elapsedAfterFirst = (nowMs() - started).coerceAtLeast(0L)
                    val remaining = budget - elapsedAfterFirst
                    val finalResult = if (first.outcome == ProbeOutcome.UNKNOWN && remaining > 0L) {
                        probeFn(normLan, remaining)
                    } else {
                        first
                    }
                    val totalElapsed = (nowMs() - started).coerceAtLeast(0L)
                    val snapshot = PrefetchSnapshot(normHost, normLan, finalResult, totalElapsed)
                    slot.completedAtMs = nowMs()
                    slot.deferred.complete(snapshot)
                } catch (ce: CancellationException) {
                    slot.deferred.cancel(ce)
                    throw ce
                } catch (_: Throwable) {
                    val totalElapsed = (nowMs() - started).coerceAtLeast(0L)
                    val snapshot = PrefetchSnapshot(normHost, normLan, ProbeResult.UNKNOWN, totalElapsed)
                    slot.completedAtMs = nowMs()
                    slot.deferred.complete(snapshot)
                }
            }
            slot.job.start()
        }
    }

    fun consume(hostOrigin: String, lanTarget: String, maxAgeMs: Long = 3_000L): PrefetchHandle? {
        val normHost = normalize(hostOrigin)
        val normLan = normalize(lanTarget)
        synchronized(slotLock) {
            val slot = activeSlot ?: return null
            if (slot.hostOrigin != normHost || slot.lanTarget != normLan) {
                activeSlot = null
                slot.job.cancel()
                slot.deferred.cancel()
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

    fun clear() {
        synchronized(slotLock) {
            val slot = activeSlot ?: return
            activeSlot = null
            slot.job.cancel()
            slot.deferred.cancel()
        }
    }
}

internal object LanPrefetch {
    private val delegate = LanPrefetcher(probeFn = LanFastProbe::probe)

    fun start(hostOrigin: String, lanTarget: String, budgetMs: Long = 1_000L) {
        delegate.start(hostOrigin, lanTarget, budgetMs)
    }

    fun consume(hostOrigin: String, lanTarget: String, maxAgeMs: Long = 3_000L): PrefetchHandle? =
        delegate.consume(hostOrigin, lanTarget, maxAgeMs)

    fun clear() {
        delegate.clear()
    }
}
