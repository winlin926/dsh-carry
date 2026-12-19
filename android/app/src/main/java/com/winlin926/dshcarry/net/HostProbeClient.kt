package com.winlin926.dshcarry.net

import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadFactory
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/** Result of one liveness probe. [latencyMs] is non-null only when [online] is true. */
data class ProbeResult(val online: Boolean, val latencyMs: Long?) {
    companion object {
        val OFFLINE = ProbeResult(online = false, latencyMs = null)
    }
}

/** One cancellable probe. [execute] and [cancel] may be called from different threads. */
interface ProbeCall {
    fun execute(): ProbeResult
    fun cancel()
}

/** Opens probe calls. [origin] is always a normalized origin from [HostUrlPolicy]. */
fun interface ProbeTransport {
    fun open(origin: String, timeoutMs: Int): ProbeCall
}

/**
 * GET {origin}/.well-known/dsh-remote with the platform default TLS validation and no redirects.
 * Any exception, non-2xx status (including 3xx), or rejected origin is simply offline.
 */
internal class HttpProbeCall(private val origin: String, private val timeoutMs: Int) : ProbeCall {
    private val cancelled = AtomicBoolean(false)

    @Volatile
    private var connection: HttpURLConnection? = null

    override fun cancel() {
        cancelled.set(true)
        val active = connection ?: return
        try {
            active.disconnect()
        } catch (_: Exception) {
            // Best effort: the read/connect timeout still bounds the call.
        }
    }

    override fun execute(): ProbeResult {
        if (cancelled.get()) return ProbeResult.OFFLINE
        var active: HttpURLConnection? = null
        return try {
            val opened = URL("$origin/.well-known/dsh-remote").openConnection() as? HttpURLConnection
                ?: return ProbeResult.OFFLINE
            active = opened
            connection = opened
            if (cancelled.get()) return ProbeResult.OFFLINE
            opened.connectTimeout = timeoutMs
            opened.readTimeout = timeoutMs
            opened.instanceFollowRedirects = false
            opened.useCaches = false
            opened.requestMethod = "GET"
            opened.setRequestProperty("Accept", "application/json")
            // Deliberately keep the platform default TLS socket factory and hostname verifier.
            val startedAt = System.nanoTime()
            val code = opened.responseCode
            val elapsedMs = ((System.nanoTime() - startedAt + 500_000L) / 1_000_000L).coerceAtLeast(0L)
            when {
                cancelled.get() -> ProbeResult.OFFLINE
                code in 200..299 -> ProbeResult(online = true, latencyMs = elapsedMs)
                else -> ProbeResult.OFFLINE
            }
        } catch (_: Exception) {
            ProbeResult.OFFLINE
        } finally {
            connection = null
            if (active != null) {
                try {
                    active.disconnect()
                } catch (_: Exception) {
                    // Ignore cleanup failures.
                }
            }
        }
    }
}

internal object HttpProbeTransport : ProbeTransport {
    override fun open(origin: String, timeoutMs: Int): ProbeCall = HttpProbeCall(origin, timeoutMs)
}

/**
 * Pure-JVM host liveness prober: probes paired origins concurrently with bounded parallelism.
 * Callbacks from [probeAll] arrive on worker threads; switch to the main thread before touching UI.
 * Cancel the previous [ProbeBatch] before starting a new one, and [close] the client when its owner dies.
 */
class HostProbeClient(
    private val transport: ProbeTransport = HttpProbeTransport,
    private val timeoutMs: Int = DEFAULT_TIMEOUT_MS,
    maxConcurrency: Int = DEFAULT_MAX_CONCURRENCY,
) : AutoCloseable {
    private val lifecycleLock = Any()
    private val threadSeq = AtomicInteger(0)
    private val closed = AtomicBoolean(false)
    private val activeBatches = ConcurrentHashMap.newKeySet<ProbeBatch>()
    private val executor: ExecutorService = Executors.newFixedThreadPool(
        maxConcurrency.coerceAtLeast(1),
        ThreadFactory { runnable ->
            Thread(runnable, "dsh-host-probe-${threadSeq.incrementAndGet()}").apply { isDaemon = true }
        },
    )

    /** Blocking single probe. Invalid origins are rejected locally without any network I/O. */
    fun probe(rawOrigin: String): ProbeResult {
        if (closed.get()) return ProbeResult.OFFLINE
        val origin = HostUrlPolicy.normalizeHostOrigin(rawOrigin) ?: return ProbeResult.OFFLINE
        val call = try {
            transport.open(origin, timeoutMs)
        } catch (_: Exception) {
            return ProbeResult.OFFLINE
        }
        return try {
            call.execute()
        } catch (_: Exception) {
            ProbeResult.OFFLINE
        }
    }

    /**
     * Probes [rawOrigins] with at most maxConcurrency requests in flight.
     * [onResult] receives the original entry from [rawOrigins] and is never invoked after [ProbeBatch.cancel] returns.
     */
    fun probeAll(rawOrigins: Collection<String>, onResult: (String, ProbeResult) -> Unit): ProbeBatch {
        val batch = ProbeBatch(onResult)
        val items = rawOrigins.toList()
        synchronized(lifecycleLock) {
            if (closed.get()) {
                batch.cancel()
                return batch
            }
            if (items.isEmpty()) return batch
            activeBatches.add(batch)
            batch.start(items)
        }
        return batch
    }

    /** Cancels every active batch and stops the worker pool. Idempotent. */
    override fun close() {
        val batches: List<ProbeBatch>
        synchronized(lifecycleLock) {
            if (!closed.compareAndSet(false, true)) return
            batches = activeBatches.toList()
            activeBatches.clear()
        }
        for (batch in batches) batch.cancel()
        // Let already-queued tasks run their cancelled fast-path so every batch can finish unwinding.
        executor.shutdown()
    }

    inner class ProbeBatch internal constructor(private val onResult: (String, ProbeResult) -> Unit) {
        private val cancelled = AtomicBoolean(false)
        private val callbackLock = Any()
        private val calls = ConcurrentHashMap.newKeySet<ProbeCall>()
        private val remaining = AtomicInteger(0)
        private val started = AtomicBoolean(false)
        private val done = CountDownLatch(1)

        val isCancelled: Boolean get() = cancelled.get()
        val isDone: Boolean get() = remaining.get() == 0

        internal fun start(items: List<String>) {
            if (!started.compareAndSet(false, true)) return
            remaining.set(items.size)
            for (raw in items) {
                try {
                    executor.execute { runOne(raw) }
                } catch (_: RejectedExecutionException) {
                    finishOne()
                }
            }
        }

        private fun runOne(raw: String) {
            try {
                if (cancelled.get()) return
                val origin = HostUrlPolicy.normalizeHostOrigin(raw)
                if (origin == null) {
                    deliver(raw, ProbeResult.OFFLINE)
                    return
                }
                val call = try {
                    transport.open(origin, timeoutMs)
                } catch (_: Exception) {
                    deliver(raw, ProbeResult.OFFLINE)
                    return
                }
                calls.add(call)
                if (cancelled.get()) {
                    calls.remove(call)
                    try {
                        call.cancel()
                    } catch (_: Exception) {
                        // Ignore cancellation failures.
                    }
                    return
                }
                val result = try {
                    call.execute()
                } catch (_: Exception) {
                    ProbeResult.OFFLINE
                } finally {
                    calls.remove(call)
                }
                deliver(raw, result)
            } finally {
                finishOne()
            }
        }

        private fun deliver(raw: String, result: ProbeResult) {
            synchronized(callbackLock) {
                if (cancelled.get()) return
                try {
                    onResult(raw, result)
                } catch (_: Exception) {
                    // A failing listener must not kill a pool worker.
                }
            }
        }

        private fun finishOne() {
            if (remaining.decrementAndGet() == 0) {
                activeBatches.remove(this)
                done.countDown()
            }
        }

        /** Suppresses further callbacks and aborts in-flight requests. Idempotent and safe from any thread. */
        fun cancel() {
            if (!cancelled.compareAndSet(false, true)) return
            // Let any callback that already passed the cancelled check finish before cancel() returns.
            synchronized(callbackLock) { }
            for (call in calls.toList()) {
                try {
                    call.cancel()
                } catch (_: Exception) {
                    // Ignore cancellation failures.
                }
            }
            calls.clear()
            activeBatches.remove(this)
        }

        /** Waits until every worker for this batch has unwound. */
        fun await(timeoutMs: Long = Long.MAX_VALUE): Boolean {
            if (remaining.get() == 0) return true
            return done.await(timeoutMs, TimeUnit.MILLISECONDS)
        }
    }

    companion object {
        const val DEFAULT_TIMEOUT_MS = 2500
        const val DEFAULT_MAX_CONCURRENCY = 4
    }
}
