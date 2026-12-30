package com.winlin926.dshcarry.ui

import com.winlin926.dshcarry.data.HostStore
import com.winlin926.dshcarry.data.ProtectedStorage
import com.winlin926.dshcarry.engine.GeckoRuntimeHolder
import com.winlin926.dshcarry.engine.LaunchTiming
import com.winlin926.dshcarry.engine.NetworkState
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.model.RouteRequest
import com.winlin926.dshcarry.net.DiscoveryClient
import com.winlin926.dshcarry.net.LanGrants
import com.winlin926.dshcarry.net.LanPrefetcher
import com.winlin926.dshcarry.net.LanRecovery
import com.winlin926.dshcarry.net.ParallelPrefetchHandle
import com.winlin926.dshcarry.net.RouteAccess
import com.winlin926.dshcarry.net.RouteAccess.AuthCheckResult
import com.winlin926.dshcarry.net.RouteAccess.Authorization
import com.winlin926.dshcarry.net.RouteReachabilityCache
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive

/** Connection work for a single saved computer. No view or Activity is held by a losing probe. */
internal class HostConnection(val origin: String, private val store: HostStore, storage: ProtectedStorage) {
    private val grants = LanGrants(store, storage)
    val recovery = LanRecovery(store, grants)
    private val cache = RouteReachabilityCache.shared

    suspend fun open(request: RouteRequest, network: NetworkState, requested: String?): String? {
        val budgets = ConnectionPolicy.launchProbeBudgets(request.host, origin, network, requested,
            cache.get(origin, network), store::isRevoked, store.hostsByOrigin()::get)
        return select(request, budgets, network, LanPrefetcher.shared.consumeCandidates(origin, budgets))
    }

    suspend fun selectForMode(request: RouteRequest, active: String, network: NetworkState): String? {
        val targets = ConnectionPolicy.alternateEntries(request.host, active, network, null, null,
            store::isRevoked, store.hostsByOrigin()::get)
        return select(request, targets.associateWith { ConnectionPolicy.FAILOVER_PROBE_MS }, network)
    }

    private suspend fun select(
        request: RouteRequest, budgets: Map<String, Long>, network: NetworkState,
        prefetched: ParallelPrefetchHandle? = null,
    ): String? {
        val host = request.host
        var lanRejected = false
        val known = if (budgets.isEmpty()) null else {
            LaunchTiming.mark("lan_probe_start", mapOf("candidates" to budgets.size, "prefetched" to (prefetched != null)))
            val handle = prefetched ?: LanPrefetcher.shared.probeNow(budgets)
            ConnectionPolicy.firstAuthorized(host, handle, onRejected = {
                if (ConnectionPolicy.isLanOrigin(host, it)) lanRejected = true
            }) { prepare(it, request) }
        }
        val winner = known ?: recovery.find(request, network)
        if (winner != null) {
            val lan = known == null || ConnectionPolicy.isLanOrigin(host, winner.origin)
            if (lan) cache.recordReachable(origin, network, winner.origin)
            LaunchTiming.mark("entry_probe_ok", mapOf("lan" to lan, "latencyMs" to winner.result.latencyMs))
            return winner.origin
        }
        if (!lanRejected && budgets.keys.any { ConnectionPolicy.isLanOrigin(host, it) }) {
            cache.recordUnreachable(origin, network)
        }
        return null
    }

    suspend fun authorize(target: String, request: RouteRequest): AuthCheckResult {
        val access = prepare(target, request)
        currentCoroutineContext().ensureActive()
        return access.activate()
    }

    fun prepare(target: String, request: RouteRequest): Authorization {
        if (store.routeOwner(request, target) == null) return AuthCheckResult.UNAUTHORIZED
        val access = runCatching {
            RouteAccess.prepare(request.host, target, store.findByOrigin(target),
                cookies = { GeckoRuntimeHolder.getCookieHeader(it) }, grant = grants::read,
                setOriginCookie = { address, credential, age ->
                    store.installRouteCookie(request, address, credential, age)
                },
            )
        }.getOrDefault(AuthCheckResult.TRANSIENT_ERROR)
        fun activate(): AuthCheckResult {
            if (store.routeOwner(request, target) == null) return AuthCheckResult.TRANSIENT_ERROR
            val result = runCatching { access.activate() }.getOrDefault(AuthCheckResult.TRANSIENT_ERROR)
            if (result == AuthCheckResult.REVOKED) store.setRevoked(target, true)
            if (target != origin && ConnectionPolicy.isAuthorizationRejection(result)) LaunchTiming.mark("alternate_entry_unauthorized")
            return result
        }
        return if (access is RouteAccess.Redemption) RouteAccess.Redemption(::activate) else Authorization(::activate)
    }

    /** A newly proven address may only exist in the post-probe record. Legacy HTTP cookies
     * still need a computer proof before a saved draft can be exposed to the page. */
    suspend fun restoreOrigin(request: RouteRequest, selected: String?): String? {
        val active = selected ?: origin
        val host = store.routeOwner(request, active) ?: return null
        if (active.startsWith("http://")) {
            if (selected == null || !ConnectionPolicy.isLanOrigin(host, active)) return null
            if (RouteAccess.provesLanOnSelection(host, active)) return active
            val credential = RouteAccess.credentialValue(GeckoRuntimeHolder.getCookieHeader(active))
                ?.takeIf(RouteAccess::validCredential) ?: return null
            return active.takeIf { LanGrants.verify(it, credential) }
        }
        if (host.kind == HostRecord.KIND_SERVICE && host.computerFingerprint == null) return null
        if (selected != null && host.kind != HostRecord.KIND_SERVICE) return active
        return active.takeIf { authorize(it, request) == AuthCheckResult.AUTHORIZED }
    }

    fun refresh(active: String, workspace: Boolean, allowFingerprintChange: Boolean = false): HostRecord? {
        DiscoveryClient(store).discover(origin, allowFingerprintChange)
        val host = store.findByOrigin(origin) ?: return null
        if (workspace && active == origin) grants.prepare(host, active)
        return store.findByOrigin(origin)
    }

    /** A LAN-first scan has a one-time key. Keep its LAN cookie valid during HTTPS redemption. */
    fun redeemPending() {
        val host = store.findByOrigin(origin) ?: return
        val public = host.allowedRoutes.firstOrNull { it.type == HostRouteType.PUBLIC && it.origin.startsWith("https://") }
            ?.origin ?: return
        if (store.isRevoked(public)) return
        val request = RouteRequest(host)
        val result = RouteAccess.redeemPublicCredentialIfPending(host, public,
            cookies = { GeckoRuntimeHolder.getCookieHeader(it) },
            setOriginCookie = { target, credential, age -> store.installRouteCookie(request, target, credential, age) },
        )
        if (result != AuthCheckResult.AUTHORIZED) return
        val lan = host.effectiveRoutes.firstOrNull { it.type == HostRouteType.LAN }?.origin
        val bootstrap = lan?.let { RouteAccess.credentialValue(GeckoRuntimeHolder.getCookieHeader(it)) }
        if (bootstrap != null) grants.prepare(host, public, bootstrap)
        cache.invalidateHost(public)
    }
}
