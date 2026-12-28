package com.winlin926.dshcarry.ui

import com.winlin926.dshcarry.data.HostStore
import com.winlin926.dshcarry.data.ProtectedStorage
import com.winlin926.dshcarry.engine.GeckoRuntimeHolder
import com.winlin926.dshcarry.engine.LaunchTiming
import com.winlin926.dshcarry.engine.NetworkState
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.net.DiscoveryClient
import com.winlin926.dshcarry.net.LanGrants
import com.winlin926.dshcarry.net.LanPrefetcher
import com.winlin926.dshcarry.net.RouteAccess
import com.winlin926.dshcarry.net.RouteAccess.AuthCheckResult
import com.winlin926.dshcarry.net.RouteAccess.Authorization
import com.winlin926.dshcarry.net.RouteReachabilityCache
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive

/** Connection work for a single saved computer. No view or Activity is held by a losing probe. */
internal class HostConnection(val origin: String, private val store: HostStore, storage: ProtectedStorage) {
    private val grants = LanGrants(store, storage)
    private val cache = RouteReachabilityCache.shared
    data class Entry(val selected: String? = null, val rejected: String? = null)

    suspend fun open(network: NetworkState, requested: String?): Entry {
        val host = store.findByOrigin(origin) ?: return Entry()
        val budgets = ConnectionPolicy.launchProbeBudgets(host, origin, network, requested,
            cache.get(origin, network), store::isRevoked, store.hostsByOrigin()::get)
        return race(host, budgets, network, requested, launch = true)
    }

    suspend fun selectForMode(host: HostRecord, active: String, network: NetworkState): String? {
        val targets = ConnectionPolicy.alternateEntries(host, active, network, null, null,
            store::isRevoked, store.hostsByOrigin()::get)
        return race(host, targets.associateWith { ConnectionPolicy.FAILOVER_PROBE_MS }, network, null, launch = false).selected
    }

    private suspend fun race(host: HostRecord, budgets: Map<String, Long>, network: NetworkState,
                             requested: String?, launch: Boolean): Entry {
        if (budgets.isEmpty()) return Entry()
        val probes = LanPrefetcher.shared
        val rejected = mutableListOf<String>()
        val prefetched = if (launch) probes.consumeCandidates(origin, budgets) else null
        LaunchTiming.mark("lan_probe_start", mapOf("candidates" to budgets.size, "prefetched" to (prefetched != null)))
        val handle = prefetched ?: probes.probeNow(budgets)
        val winner = ConnectionPolicy.firstAuthorized(host, handle, rejected::add) {
            prepare(it, host, changingMode = !launch)
        }
        if (winner != null) {
            val lan = ConnectionPolicy.isLanOrigin(host, winner.origin)
            if (lan) cache.recordReachable(origin, network, winner.origin)
            LaunchTiming.mark("entry_probe_ok", mapOf("lan" to lan, "latencyMs" to winner.result.latencyMs))
            return Entry(selected = winner.origin)
        }
        if (budgets.keys.any { ConnectionPolicy.isLanOrigin(host, it) } && rejected.isEmpty()) {
            cache.recordUnreachable(origin, network)
        }
        return Entry(rejected = ConnectionPolicy.unauthorizedFallback(
            ConnectionPolicy.isLanOrigin(host, origin), rejected, requested,
        ))
    }

    suspend fun authorize(target: String, host: HostRecord? = store.findByOrigin(origin)): AuthCheckResult {
        if (host == null) return AuthCheckResult.UNAUTHORIZED
        val access = prepare(target, host)
        currentCoroutineContext().ensureActive()
        return access.activate()
    }

    fun stillPaired(host: HostRecord, target: String, changingMode: Boolean): Boolean {
        val saved = store.findByOrigin(origin) ?: return false
        val current = if (changingMode) saved.copy(mode = host.mode) else saved
        return !store.isRevoked(target) && current.canResume(host, target)
    }

    fun prepare(target: String, host: HostRecord, changingMode: Boolean = false): Authorization {
        if (store.isRevoked(target)) return AuthCheckResult.UNAUTHORIZED
        val access = runCatching {
            RouteAccess.prepare(host, target, store.findByOrigin(target),
                cookies = { GeckoRuntimeHolder.getCookieHeader(it) }, grant = grants::read,
                setOriginCookie = { address, credential, age ->
                    stillPaired(host, target, changingMode) && GeckoRuntimeHolder.setOriginCookie(address, credential, age)
                },
            )
        }.getOrDefault(AuthCheckResult.TRANSIENT_ERROR)
        fun activate(): AuthCheckResult {
            if (!stillPaired(host, target, changingMode)) return AuthCheckResult.TRANSIENT_ERROR
            val result = runCatching { access.activate() }.getOrDefault(AuthCheckResult.TRANSIENT_ERROR)
            if (result == AuthCheckResult.REVOKED) store.setRevoked(target, true)
            return result
        }
        return if (access is RouteAccess.Redemption) RouteAccess.Redemption(::activate) else Authorization(::activate)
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
        val result = RouteAccess.redeemPublicCredentialIfPending(host, public,
            cookies = { GeckoRuntimeHolder.getCookieHeader(it) },
            setOriginCookie = { target, credential, age -> GeckoRuntimeHolder.setOriginCookie(target, credential, age) },
        )
        if (result != AuthCheckResult.AUTHORIZED) return
        val lan = host.effectiveRoutes.firstOrNull { it.type == HostRouteType.LAN }?.origin
        val bootstrap = lan?.let { RouteAccess.credential(GeckoRuntimeHolder.getCookieHeader(it), false)?.substringAfter('=') }
        if (bootstrap != null) grants.prepare(host, public, bootstrap)
        cache.invalidateHost(public)
    }
}
