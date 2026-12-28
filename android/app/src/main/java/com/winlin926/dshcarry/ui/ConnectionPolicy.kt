package com.winlin926.dshcarry.ui

import com.winlin926.dshcarry.engine.NetworkState
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.net.HostUrlPolicy
import com.winlin926.dshcarry.net.LanPrefetcher
import com.winlin926.dshcarry.net.ParallelPrefetchHandle
import com.winlin926.dshcarry.net.ParallelProbeMatch
import com.winlin926.dshcarry.net.ProbeResult
import com.winlin926.dshcarry.net.RouteAccess
import com.winlin926.dshcarry.net.RouteReachabilityCache
import java.net.URI
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeoutOrNull

/** Shared candidate and latency rules for opening and moving a session. */
internal object ConnectionPolicy {
    const val VPN_LAN_PROBE_MS = 400L
    const val FAILOVER_PROBE_MS = 2_000L
    private const val AUTHORIZATION_MS = 6_000L

    // Same margin as LineSelector. Only a very large gap can skip the second round.
    fun worthNavigating(currentMs: Long, targetMs: Long): Boolean =
        currentMs - targetMs >= maxOf(3L, (currentMs + 9) / 10)

    enum class Reason { FASTER, FAILOVER, NEEDS_PAIRING }
    data class Choice(val origin: String, val latencyMs: Long, val reason: Reason)

    /** Start with saved routes. Refreshing the primary may reveal the first usable alternative. */
    suspend fun resumeAutomatic(
        host: HostRecord,
        active: String,
        refresh: suspend () -> HostRecord?,
        schedule: (Long) -> Unit,
    ) {
        schedule(500L)
        if (active != host.origin) return
        val updated = refresh() ?: return
        if (updated.allowedRoutes != host.allowedRoutes || updated.fingerprint != host.fingerprint ||
            updated.computerFingerprint != host.computerFingerprint) schedule(500L)
    }

    /** Each probe has its own deadline. Even the last timely reply gets the full access-check window. */
    suspend fun firstAuthorized(
        host: HostRecord,
        handle: ParallelPrefetchHandle,
        onRejected: (String) -> Unit,
        prepare: suspend (String) -> RouteAccess.Authorization,
    ): ParallelProbeMatch? = withTimeoutOrNull(handle.budgets.values.max() + AUTHORIZATION_MS) {
        data class Candidate(val probe: ParallelProbeMatch, val access: RouteAccess.Authorization)
        handle.awaitVerified(check = { item ->
            if (!item.result.matches(host.fingerprintFor(item.origin))) null
            else Candidate(item, prepare(item.origin))
        }, defer = { it.access is RouteAccess.Redemption }) { (probe, access) ->
            val result = access.activate()
            if (probe.origin != host.origin && isAuthorizationRejection(result)) onRejected(probe.origin)
            result == RouteAccess.AuthCheckResult.AUTHORIZED
        }?.probe
    }

    /** A lost entry needs the first usable route. A live one needs a stable improvement.
     * All challengers share the active measurements but never wait on each other. */
    suspend fun chooseForSession(
        active: String,
        alternatives: List<String>,
        fingerprint: (String) -> String?,
        directLatency: () -> Long?,
        prepare: suspend (String) -> RouteAccess.Authorization,
        activeUnavailable: Boolean = false,
        initialProbe: Deferred<ProbeResult>? = null,
        probes: LanPrefetcher = LanPrefetcher.shared,
    ): Choice? = coroutineScope {
        if (alternatives.isEmpty() || directLatency()?.let { !worthNavigating(it, 0L) } == true) {
            return@coroutineScope null
        }
        val budget = if (activeUnavailable) FAILOVER_PROBE_MS else 1_000L
        fun ProbeResult.latency(origin: String) = latencyMs?.takeIf { matches(fingerprint(origin)) }
        suspend fun measure(origin: String) = probes.probeFn(origin, budget).latency(origin)
        fun current(ms: Long?) = listOfNotNull(ms, directLatency()).minOrNull()
        val first = async {
            if (activeUnavailable) null else (initialProbe?.await() ?: probes.probeFn(active, budget)).latency(active)
        }
        val second = async(start = CoroutineStart.LAZY) { measure(active) }

        suspend fun qualify(item: ParallelProbeMatch): Choice? {
            val origin = item.origin
            val ms = item.result.latency(origin) ?: return null
            val baseline = current(first.await())
            if (activeUnavailable) return if (baseline == null) Choice(origin, ms, Reason.FAILOVER) else null
            if (baseline != null && !worthNavigating(baseline, ms)) return null
            if (baseline != null && baseline >= 500 && ms <= 50) return Choice(origin, ms, Reason.FASTER)
            delay(500L)
            second.start()
            val next = measure(origin) ?: return null
            val confirmed = current(second.await()) ?: baseline
            if (confirmed == null) return Choice(origin, next, Reason.FAILOVER)
            return Choice(origin, next, Reason.FASTER).takeIf { worthNavigating(confirmed, next) }
        }

        data class Candidate(val choice: Choice, val access: RouteAccess.Authorization)
        var rejected: Choice? = null
        try {
            val handle = probes.probeNow(alternatives.associateWith { budget })
            val winner = handle.awaitVerified(check = { item ->
                qualify(item)?.let { Candidate(it, prepare(it.origin)) }
            }, defer = { it.access is RouteAccess.Redemption }) { (choice, access) ->
                val result = access.activate()
                if (choice.reason == Reason.FAILOVER && isAuthorizationRejection(result) &&
                    choice.latencyMs < (rejected?.latencyMs ?: Long.MAX_VALUE)) {
                    rejected = choice.copy(reason = Reason.NEEDS_PAIRING)
                }
                result == RouteAccess.AuthCheckResult.AUTHORIZED
            }
            winner?.choice ?: rejected
        } finally {
            first.cancel()
            second.cancel()
        }
    }

    /** Prefetch and session launch share one deadline per address. Only LAN probes get the VPN shortcut. */
    fun launchProbeBudgets(
        record: HostRecord?, canonical: String, networkState: NetworkState, requested: String?,
        cached: RouteReachabilityCache.Entry?, isRevoked: (String) -> Boolean, findPaired: (String) -> HostRecord?,
    ): Map<String, Long> {
        if (record == null || record.fingerprint.isNullOrBlank()) return emptyMap()
        val alternates = alternateEntries(record, canonical, networkState, requested, cached, isRevoked, findPaired)
        if (alternates.isEmpty()) return emptyMap()
        val vpn = networkState.needsVpnLanProbe()
        val lanBudget = if (vpn) VPN_LAN_PROBE_MS else 1_000L
        val types = record.allowedRoutes.associate { it.origin to it.type }
        val includePrimary = canonical in types && !isRevoked(canonical) &&
            (types[canonical] != HostRouteType.LAN || networkState.isLocalPhysical() || vpn)
        val targets = if (includePrimary) alternates + canonical else alternates
        return targets.associateWith { if (types[it] == HostRouteType.LAN) lanBudget else FAILOVER_PROBE_MS }
    }

    fun alternateEntries(
        record: HostRecord,
        active: String,
        networkState: NetworkState,
        requestedEntryOrigin: String?,
        cached: RouteReachabilityCache.Entry?,
        isRevoked: (String) -> Boolean,
        findPaired: (String) -> HostRecord?,
    ): List<String> {
        if (record.effectiveRoutes.none { it.origin == active }) return emptyList()
        val routes = record.allowedRoutes
        val skipLan = networkState.needsVpnLanProbe() && cached == RouteReachabilityCache.Entry.Unreachable
        val lan = if (skipLan) emptyList() else selectCandidates(record, active, networkState)
        val public = routes.filter { it.type != HostRouteType.LAN }.map { it.origin }
        val ordered = linkedSetOf<String>()
        requestedEntryOrigin?.takeIf { it in public || it in lan }?.let(ordered::add)
        (cached as? RouteReachabilityCache.Entry.Reachable)?.origin?.takeIf { it in lan }?.let(ordered::add)
        ordered.addAll(lan)
        ordered.addAll(public)
        return ordered.filter { origin ->
            origin != active && !isRevoked(origin) && RouteAccess.candidate(record, origin, findPaired(origin)) != null
        }
    }

    /** True when [origin] is a LAN route of [record] (or a private address when no route is known). */
    fun isLanOrigin(record: HostRecord?, origin: String): Boolean {
        val normalized = HostUrlPolicy.normalizeHostOrigin(origin) ?: return false
        val route = record?.effectiveRoutes?.firstOrNull { it.origin == normalized }
        if (route != null) return route.type == HostRouteType.LAN
        return HostUrlPolicy.isPrivateOrLoopbackHost(URI(normalized).host.orEmpty())
    }

    /** Definite authorization rejections only: transient probe/auth errors are not missing pairing. */
    fun isAuthorizationRejection(result: RouteAccess.AuthCheckResult): Boolean =
        result == RouteAccess.AuthCheckResult.UNAUTHORIZED || result == RouteAccess.AuthCheckResult.REVOKED

    /**
     * Reachable-but-unauthorized alternate to keep on screen instead of a dead canonical LAN page.
     * Probe failures never reach [rejected]; a public canonical stays authoritative.
     */
    fun unauthorizedFallback(canonicalIsLan: Boolean, rejected: List<String>, requestedEntryOrigin: String?): String? {
        if (!canonicalIsLan) return null
        return rejected.firstOrNull { it == requestedEntryOrigin } ?: rejected.firstOrNull()
    }

    /** VPN on cellular can still reach a LAN. A previous miss only suppresses background probes. */
    fun selectCandidates(
        record: HostRecord?,
        currentOrigin: String,
        networkState: NetworkState,
    ): List<String> {
        if (!networkState.isLocalPhysical() && !networkState.needsVpnLanProbe()) return emptyList()
        val current = HostUrlPolicy.normalizeHostOrigin(currentOrigin) ?: return emptyList()
        val host = record ?: return emptyList()
        val routes = host.effectiveRoutes
        if (routes.none { it.origin == current }) return emptyList()
        return host.allowedRoutes.filter { it.type == HostRouteType.LAN && it.origin != current }
            .map { it.origin }
            .sortedBy { !it.startsWith("https://") }
    }

    /**
     * Returns the best non-LAN fallback origin (public gateway or self-hosted relay) when currently
     * on a LAN route, even if the host was originally paired over LAN.
     */
    fun publicFallbackOrigin(
        record: HostRecord,
        activeOrigin: String,
        isRevoked: (String) -> Boolean = { false },
    ): String? {
        val active = HostUrlPolicy.normalizeHostOrigin(activeOrigin) ?: return null
        val host = record
        val routes = host.effectiveRoutes
        val activeRoute = routes.firstOrNull { it.origin == active }
        val activeIsLan = activeRoute?.type == HostRouteType.LAN ||
            HostUrlPolicy.isPrivateOrLoopbackHost(URI(active).host.orEmpty())
        if (!activeIsLan) return null
        return host.allowedRoutes
            .filter { it.type != HostRouteType.LAN && it.origin != active && !isRevoked(it.origin) }
            .minByOrNull {
                when {
                    it.origin == host.origin -> 1
                    it.type == HostRouteType.PUBLIC -> 2
                    else -> 3
                }
            }?.origin
    }
}
