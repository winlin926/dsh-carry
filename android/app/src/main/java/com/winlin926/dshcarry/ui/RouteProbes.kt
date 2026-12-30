package com.winlin926.dshcarry.ui

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.RouteHealth
import com.winlin926.dshcarry.model.RouteProbe
import com.winlin926.dshcarry.model.routeView
import com.winlin926.dshcarry.net.HostProbeClient
import com.winlin926.dshcarry.net.ProbeOutcome
import com.winlin926.dshcarry.net.RouteSamples
import com.winlin926.dshcarry.net.probeNetwork
import org.json.JSONObject

/** One refresh per visible surface. Only the session has a live WebRTC transport. */
internal class RouteProbes internal constructor(
    private val currentNetwork: () -> Long?,
    private val onDiscovery: ((HostRecord, JSONObject) -> Unit)? = null,
    private val client: HostProbeClient = HostProbeClient(),
    private val samples: RouteSamples = RouteSamples.shared,
    private val clock: () -> Long = SystemClock::elapsedRealtime,
    private val post: (() -> Unit) -> Unit,
    private val postDelayed: (() -> Unit, Long) -> Unit,
    private val clearPosts: () -> Unit,
) : AutoCloseable {
    constructor(
        context: Context,
        onDiscovery: ((HostRecord, JSONObject) -> Unit)? = null,
    ) : this(context, onDiscovery, Handler(Looper.getMainLooper()))

    private constructor(
        context: Context,
        onDiscovery: ((HostRecord, JSONObject) -> Unit)?,
        main: Handler,
    ) : this(
        currentNetwork = context::probeNetwork,
        onDiscovery = onDiscovery,
        post = { task -> main.post { task() } },
        postDelayed = { task, delayMs -> main.postDelayed({ task() }, delayMs) },
        clearPosts = { main.removeCallbacksAndMessages(null) },
    )

    private var generation = 0L
    // Replace the map only when the set of routes changes. Cards observe their own entries.
    private var entries by mutableStateOf<Map<String, MutableState<RouteProbe>>>(emptyMap())
    var direct by mutableStateOf<RouteProbe?>(null)
        private set
    val checking by derivedStateOf {
        direct?.health == RouteHealth.CHECKING || entries.values.any { it.value.health == RouteHealth.CHECKING }
    }

    fun view(host: HostRecord) = host.routeView { entries[it]?.value }

    fun start(hosts: List<HostRecord>, fresh: Boolean = false, requestDirect: ((Long) -> Unit)? = null) {
        cancel()
        val id = generation
        extend(hosts, fresh)
        if (requestDirect != null) {
            direct = RouteProbe(RouteHealth.CHECKING)
            postDelayed({ completeDirect(id, null) }, 3_000L)
            requestDirect(id)
        }
    }

    fun extend(hosts: List<HostRecord>, fresh: Boolean = false) {
        val owners = mutableMapOf<String, HostRecord>()
        for (host in hosts) for (route in host.allowedRoutes) {
            if (route.origin in entries) continue
            if (host.origin == route.origin) owners[route.origin] = host
            else owners.putIfAbsent(route.origin, host)
        }
        if (owners.isEmpty()) return
        val id = generation
        val network = currentNetwork()
        samples.onNetwork(network)
        val pending = mutableSetOf<String>()
        entries = entries + owners.mapValues { (origin, host) ->
            val cached = if (fresh) null else samples.read(host, origin)
            val reading = mutableStateOf(cached?.probe ?: RouteProbe())
            if (cached == null) {
                pending.add(origin)
            } else {
                // Refresh once if this surface is still visible when the borrowed reading expires.
                postDelayed({
                    if (generation != id) return@postDelayed
                    val activeNetwork = currentNetwork()
                    samples.onNetwork(activeNetwork)
                    reading.value = RouteProbe()
                    probe(owners, setOf(origin), activeNetwork)
                }, (cached.expires - clock()).coerceAtLeast(0L))
            }
            reading
        }
        if (pending.isNotEmpty()) probe(owners, pending, network)
    }

    private fun probe(owners: Map<String, HostRecord>, origins: Set<String>, network: Long?) {
        val id = generation
        origins.forEach(samples::forget)
        client.probeAll(origins) { origin, result ->
            post {
                if (generation != id) return@post
                val activeNetwork = currentNetwork()
                if (network != activeNetwork) {
                    samples.onNetwork(activeNetwork)
                    probe(owners, setOf(origin), activeNetwork)
                    return@post
                }
                val host = owners.getValue(origin)
                val probe = when (result.outcome) {
                    ProbeOutcome.ONLINE -> RouteProbe(RouteHealth.ONLINE, result.latencyMs, result.fingerprint)
                    ProbeOutcome.OFFLINE -> RouteProbe(RouteHealth.OFFLINE)
                    ProbeOutcome.UNKNOWN -> RouteProbe(RouteHealth.UNKNOWN)
                }
                samples.record(host, origin, probe)
                entries.getValue(origin).value = probe
                if (host.origin == origin && result.discovery != null) {
                    onDiscovery?.invoke(host, result.discovery)
                }
            }
        }
    }

    fun completeDirect(id: Long, ms: Long?) {
        if (id != generation || direct?.health != RouteHealth.CHECKING) return
        direct = if (ms != null && ms >= 0) RouteProbe(RouteHealth.ONLINE, ms.coerceAtLeast(1)) else RouteProbe(RouteHealth.UNKNOWN)
    }

    fun cancel() {
        generation++
        client.cancelAll()
        clearPosts()
        direct = null
        entries = emptyMap()
    }

    override fun close() {
        cancel()
        client.close()
    }
}
