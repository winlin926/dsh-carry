package com.winlin926.dshcarry.ui

import com.winlin926.dshcarry.data.HostStore
import com.winlin926.dshcarry.data.ProtectedStorage
import com.winlin926.dshcarry.engine.GeckoRuntimeHolder
import com.winlin926.dshcarry.engine.LaunchTiming
import com.winlin926.dshcarry.engine.NetworkState
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.model.allowedRoutes
import com.winlin926.dshcarry.model.effectiveRoutes
import com.winlin926.dshcarry.net.DiscoveryClient
import com.winlin926.dshcarry.net.LanGrants
import com.winlin926.dshcarry.net.LanPrefetch
import com.winlin926.dshcarry.net.RouteAccess
import com.winlin926.dshcarry.net.RouteAccess.AuthCheckResult
import com.winlin926.dshcarry.net.RouteReachabilityCache
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withTimeoutOrNull

/** Connection work for a single saved computer. No view or Activity is held by a losing probe. */
internal class HostConnection(val origin: String, private val store: HostStore, storage: ProtectedStorage) {
    private val grants = LanGrants(store, storage)
    private val cache = RouteReachabilityCache.shared
    data class Entry(val selected: String? = null, val rejected: String? = null)

    suspend fun open(network: NetworkState, requested: String?): Entry {
        val host = store.findByOrigin(origin) ?: return Entry()
        val candidates = ConnectionPolicy.launchCandidates(host, origin, network, requested,
            cache.get(origin, network), store::isRevoked, store::findByOrigin)
        return race(host, candidates, network, requested, launch = true)
    }

    suspend fun race(host: HostRecord, candidates: List<String>, network: NetworkState,
                     requested: String? = null, launch: Boolean = false): Entry {
        if (candidates.isEmpty()) return Entry()
        val budget = if (!launch) 2_000L else if (network.needsVpnLanProbe())
            SessionLaunchPolicy.VPN_LAN_PROBE_TIMEOUT_MS else SessionLaunchPolicy.LAN_PROBE_TIMEOUT_MS
        val prefetched = if (launch) LanPrefetch.consumeCandidates(origin, candidates) else null
        val handle = prefetched ?: LanPrefetch.probeNow(candidates, budget)
        LaunchTiming.mark("lan_probe_start", mapOf("candidates" to candidates.size, "prefetched" to (prefetched != null)))
        val rejected = CopyOnWriteArrayList<String>()
        val winner = try {
            withTimeoutOrNull(if (launch && host.allows(origin)) 1_200L else 6_000L) {
                handle.awaitFirstMatch(host.fingerprint, fingerprintFor = host::fingerprintFor) { target ->
                    val result = authorize(target, host)
                    if (target != origin && ConnectionPolicy.isAuthorizationRejection(result)) rejected.add(target)
                    result == AuthCheckResult.AUTHORIZED
                }
            }
        } finally {
            handle.cancel()
        }
        if (winner != null) {
            val lan = ConnectionPolicy.isLanOrigin(host, winner.origin)
            if (lan) cache.recordReachable(origin, network, winner.origin)
            LaunchTiming.mark("entry_probe_ok", mapOf("lan" to lan, "latencyMs" to winner.result.latencyMs))
            return Entry(selected = winner.origin)
        }
        if (candidates.any { ConnectionPolicy.isLanOrigin(host, it) } && rejected.isEmpty()) {
            cache.recordUnreachable(origin, network)
        }
        return Entry(rejected = ConnectionPolicy.unauthorizedFallback(
            ConnectionPolicy.isLanOrigin(host, origin), rejected.toList(), requested,
        ))
    }

    suspend fun authorize(target: String, host: HostRecord? = store.findByOrigin(origin)): AuthCheckResult {
        if (host == null || store.isRevoked(target)) return AuthCheckResult.UNAUTHORIZED
        val job = currentCoroutineContext()
        val result = runCatching {
            RouteAccess.authorize(host, target, store.findByOrigin(target),
                cookies = { GeckoRuntimeHolder.getCookieHeader(it) }, grant = grants::read,
                setOriginCookie = { address, credential, age ->
                    job.isActive && !store.isRevoked(address) && store.findByOrigin(origin)?.id == host.id &&
                        GeckoRuntimeHolder.setOriginCookie(address, credential, age)
                },
            )
        }.getOrDefault(AuthCheckResult.TRANSIENT_ERROR)
        if (result == AuthCheckResult.REVOKED && job.isActive) store.setRevoked(target, true)
        return result
    }

    /** A winning HTTPS gateway already passed the launch checks. Recheck a relay's
     * selected computer, any fallback, and the proof for a plain HTTP page. */
    suspend fun restoreOrigin(host: HostRecord, entry: Entry): String? {
        val active = entry.selected ?: host.origin
        if (store.isRevoked(active) || !host.allows(active)) return null
        if (active.startsWith("http://")) {
            if (!ConnectionPolicy.isLanOrigin(host, active)) return null
            val credential = RouteAccess.credential(GeckoRuntimeHolder.getCookieHeader(active), false)
                ?.substringAfter('=')?.takeIf(RouteAccess::validCredential) ?: return null
            return active.takeIf { LanGrants.verify(it, credential) }
        }
        if (host.kind == HostRecord.KIND_SERVICE && host.computerFingerprint == null) return null
        if (entry.selected != null && host.kind != HostRecord.KIND_SERVICE) return active
        return active.takeIf { authorize(it, host) == AuthCheckResult.AUTHORIZED }
    }

    fun refresh(active: String, workspace: Boolean): HostRecord? {
        if (active != origin) return null
        DiscoveryClient(store).discover(origin)
        val host = store.findByOrigin(origin) ?: return null
        if (workspace) grants.prepare(host, active)
        return store.findByOrigin(origin)
    }

    /** A LAN-first scan has a one-time key. Keep its LAN cookie valid during HTTPS redemption. */
    fun redeemPending() {
        val host = store.findByOrigin(origin) ?: return
        val public = host.allowedRoutes().firstOrNull { it.type == HostRouteType.PUBLIC && it.origin.startsWith("https://") }
            ?.origin ?: return
        if (store.isRevoked(public)) return
        val result = RouteAccess.redeemPublicCredentialIfPending(host, public,
            cookies = { GeckoRuntimeHolder.getCookieHeader(it) },
            setOriginCookie = { target, credential, age -> GeckoRuntimeHolder.setOriginCookie(target, credential, age) },
        )
        if (result != AuthCheckResult.AUTHORIZED) return
        val lan = host.effectiveRoutes().firstOrNull { it.type == HostRouteType.LAN }?.origin
        val bootstrap = lan?.let { RouteAccess.credential(GeckoRuntimeHolder.getCookieHeader(it), false)?.substringAfter('=') }
        if (bootstrap != null) grants.prepare(host, public, bootstrap)
        cache.invalidateHost(public)
    }
}
