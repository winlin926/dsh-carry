package com.winlin926.dshcarry.net

import com.winlin926.dshcarry.data.HostStore
import com.winlin926.dshcarry.engine.GeckoRuntimeHolder
import com.winlin926.dshcarry.engine.LaunchTiming
import com.winlin926.dshcarry.engine.NetworkState
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.model.RouteRequest
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive

/** Rediscovery is for paired computers only. The relay fingerprint identifies a server, not a PC. */
internal class LanRecovery(private val store: HostStore, private val grants: LanGrants) {
    suspend fun find(request: RouteRequest, network: NetworkState): ParallelProbeMatch? {
        val host = request.host
        val fingerprint = identity(host, network) ?: return null
        if (store.isRevoked(host.origin)) return null
        val credentials = RouteAccess.recoveryCredentials(host, grants.read(host)) { GeckoRuntimeHolder.getCookieHeader(it) }
        if (credentials.isEmpty()) return null
        currentCoroutineContext().ensureActive()
        LaunchTiming.mark("lan_discovery_start")
        val started = System.nanoTime()
        val selected = LanDiscovery.find(fingerprint) verify@{ target ->
            if (store.routeOwner(request, target, discovering = true) == null) return@verify null
            val probe = LanFastProbe.probe(target, 1000)
            if (!probe.matches(fingerprint)) return@verify null
            val access = RouteAccess.proveLan(target, credentials, install = { address, value, age ->
                store.installRouteCookie(request, address, value, age, discovering = true)
            })
            currentCoroutineContext().ensureActive()
            if (access.activate() != RouteAccess.AuthCheckResult.AUTHORIZED) return@verify null
            currentCoroutineContext().ensureActive()
            if (!store.rememberLan(request, target)) return@verify null
            ParallelProbeMatch(target, probe, (System.nanoTime() - started) / 1_000_000)
        }
        LaunchTiming.mark("lan_discovery_finished", mapOf("ok" to (selected != null)))
        return selected
    }

    companion object {
        fun identity(host: HostRecord, network: NetworkState): String? {
            if (!network.isLocalPhysical() || !host.mode.allows(HostRouteType.LAN)) return null
            return host.pairedComputerFingerprint
        }
    }
}
