package com.winlin926.dshcarry.ui

import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.RouteHealth
import com.winlin926.dshcarry.model.RouteProbe
import com.winlin926.dshcarry.model.allowedRoutes
import com.winlin926.dshcarry.net.HostProbeClient
import com.winlin926.dshcarry.net.ProbeOutcome

/** One refresh per visible surface. Only the session has a live WebRTC transport. */
internal class RouteProbes : AutoCloseable {
    private val main = Handler(Looper.getMainLooper())
    private val client = HostProbeClient()
    private var batch: HostProbeClient.ProbeBatch? = null
    private var generation = 0L
    var entries by mutableStateOf<Map<String, RouteProbe>>(emptyMap())
        private set
    var direct by mutableStateOf<RouteProbe?>(null)
        private set
    val checking get() = direct?.health == RouteHealth.CHECKING || entries.values.any { it.health == RouteHealth.CHECKING }

    fun start(hosts: List<HostRecord>, requestDirect: ((Long) -> Unit)? = null) {
        cancel()
        val id = generation
        val origins = hosts.flatMap { host -> host.allowedRoutes().map { it.origin } }.distinct()
        entries = origins.associateWith { RouteProbe(RouteHealth.CHECKING) }
        batch = client.probeAll(origins) { origin, result ->
            main.post {
                if (generation != id) return@post
                val probe = when (result.outcome) {
                    ProbeOutcome.ONLINE -> RouteProbe(RouteHealth.ONLINE, result.latencyMs?.coerceAtLeast(1), result.fingerprint)
                    ProbeOutcome.OFFLINE -> RouteProbe(RouteHealth.OFFLINE)
                    ProbeOutcome.UNKNOWN -> RouteProbe(RouteHealth.UNKNOWN)
                }
                entries = entries + (origin to probe)
            }
        }
        if (requestDirect != null) {
            direct = RouteProbe(RouteHealth.CHECKING)
            main.postDelayed({ completeDirect(id, null) }, 3_000L)
            requestDirect(id)
        }
    }

    fun completeDirect(id: Long, ms: Long?) {
        if (id != generation || direct?.health != RouteHealth.CHECKING) return
        direct = if (ms != null && ms > 0) RouteProbe(RouteHealth.ONLINE, ms) else RouteProbe(RouteHealth.UNKNOWN)
    }

    fun cancel() {
        generation++
        batch?.cancel()
        batch = null
        main.removeCallbacksAndMessages(null)
        direct = null
        entries = emptyMap()
    }

    override fun close() {
        cancel()
        client.close()
    }
}
