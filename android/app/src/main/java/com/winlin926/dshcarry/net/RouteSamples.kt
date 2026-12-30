package com.winlin926.dshcarry.net

import android.content.Context
import android.net.ConnectivityManager
import android.os.SystemClock
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.model.RouteHealth
import com.winlin926.dshcarry.model.RouteProbe
import java.util.concurrent.ConcurrentHashMap

internal fun Context.probeNetwork(): Long? =
    getSystemService(ConnectivityManager::class.java)?.activeNetwork?.networkHandle

/** Short-lived readings for display only. Launch, handover and authorization always verify their own candidates. */
internal class RouteSamples(private val clock: () -> Long = SystemClock::elapsedRealtime) {
    data class Sample(val hostId: String, val type: HostRouteType, val probe: RouteProbe, val expires: Long)

    private val samples = ConcurrentHashMap<String, Sample>()
    private var network: Long? = null

    fun clear() = samples.clear()

    fun invalidateHost(id: String) {
        samples.values.removeIf { it.hostId == id }
    }

    fun forget(origin: String) {
        samples.remove(origin)
    }

    fun onNetwork(handle: Long?) {
        if (handle != network) {
            clear()
            network = handle
        }
        val now = clock()
        samples.values.removeIf { it.expires <= now }
    }

    fun recordEntry(host: HostRecord, origin: String, ms: Long) {
        // A relay's discovery describes the node, not the computer at the end of a session.
        if (host.kind == HostRecord.KIND_SERVICE && origin == host.origin) return
        record(host, origin, RouteProbe(RouteHealth.ONLINE, ms, host.fingerprintFor(origin)))
    }

    fun record(host: HostRecord, origin: String, probe: RouteProbe) {
        if (network == null || probe.health != RouteHealth.ONLINE || probe.latencyMs == null ||
            probe.fingerprint == null || host.fingerprintFor(origin) != probe.fingerprint) return
        val route = host.allowedRoutes.firstOrNull { it.origin == origin } ?: return
        samples[origin] = Sample(host.id, route.type, probe, clock() + FRESH_MS)
    }

    fun read(host: HostRecord, origin: String): Sample? {
        val sample = samples[origin] ?: return null
        return sample.takeIf {
            it.hostId == host.id && it.probe.fingerprint == host.fingerprintFor(origin) &&
                host.allowedRoutes.any { route -> route.origin == origin && route.type == sample.type } &&
                it.expires > clock()
        }
    }

    companion object {
        const val FRESH_MS = 10_000L
        val shared = RouteSamples()
    }
}
