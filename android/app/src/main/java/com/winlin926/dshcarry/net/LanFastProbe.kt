package com.winlin926.dshcarry.net

import android.util.Log
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Hard-deadline LAN liveness probe for the launch fast path. Uses the same discovery endpoint as
 * HostProbeClient, but owns its socket so the 200ms budget cancels an unreachable LAN route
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
