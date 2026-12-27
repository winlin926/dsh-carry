package com.winlin926.dshcarry.ui

import com.winlin926.dshcarry.engine.NetworkState
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.allowedRoutes
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.model.effectiveRoutes
import com.winlin926.dshcarry.net.HostUrlPolicy
import com.winlin926.dshcarry.net.ProbeResult
import com.winlin926.dshcarry.net.RouteAccess
import com.winlin926.dshcarry.net.RouteReachabilityCache
import java.net.URI
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay

/** Shared candidate and latency rules for opening and moving a session. */
internal object ConnectionPolicy {
    // Same margin as LineSelector. Only a very large gap can skip the second round.
    fun worthNavigating(currentMs: Long, targetMs: Long): Boolean =
        currentMs - targetMs >= maxOf(3L, (currentMs + 9) / 10)

    enum class Reason { FASTER, FAILOVER, NEEDS_PAIRING }
    data class Choice(val origin: String, val latencyMs: Long, val reason: Reason)

    /** Probe without credentials. Only authorize stable winners, in latency order. */
    suspend fun chooseForSession(
        active: String,
        alternatives: List<String>,
        fingerprint: (String) -> String?,
        directLatency: () -> Long?,
        probe: suspend (String) -> ProbeResult,
        authorize: suspend (String) -> RouteAccess.AuthCheckResult,
    ): Choice? {
        if (alternatives.isEmpty()) return null
        suspend fun measure(origin: String) = probe(origin).takeIf { it.matches(fingerprint(origin)) }?.latencyMs
        if (directLatency()?.let { !worthNavigating(it, 0L) } == true) return null

        var currentLatency = 0L
        var reason = Reason.FAILOVER
        suspend fun round(targets: List<String>): List<Choice> = coroutineScope {
            val times = (targets + active).map { origin -> async { origin to measure(origin) } }.awaitAll().toMap()
            // The active document may already be using a faster WebRTC channel.
            val current = listOfNotNull(times[active], directLatency()).minOrNull()
            // Only two misses justify interrupting the user with a recovery prompt.
            if (current != null) {
                reason = Reason.FASTER
                currentLatency = current
            }
            targets.mapNotNull { origin ->
                val ms = times[origin] ?: return@mapNotNull null
                if (current != null && !worthNavigating(current, ms)) return@mapNotNull null
                Choice(origin, ms, reason)
            }
        }
        val first = round(alternatives)
        if (first.isEmpty()) return null
        val clearWinners = first.filter { it.reason == Reason.FASTER && it.latencyMs <= 50 && currentLatency >= 500 }
        val confirmed = clearWinners.ifEmpty {
            delay(500L)
            round(first.map { it.origin })
        }.sortedBy { it.latencyMs }
        var rejected: Choice? = null
        for (candidate in confirmed) {
            val result = authorize(candidate.origin)
            if (result == RouteAccess.AuthCheckResult.AUTHORIZED) return candidate
            if (reason == Reason.FAILOVER && rejected == null && isAuthorizationRejection(result)) {
                rejected = candidate.copy(reason = Reason.NEEDS_PAIRING)
            }
        }
        return rejected
    }

    /** Avoid an extra network round trip when there is only one possible entry. */
    fun launchCandidates(
        record: HostRecord?, canonical: String, networkState: NetworkState, requested: String?,
        cached: RouteReachabilityCache.Entry?, isRevoked: (String) -> Boolean, findPaired: (String) -> HostRecord?,
    ): List<String> {
        if (record == null || record.fingerprint.isNullOrBlank()) return emptyList()
        val alternates = alternateEntries(record, canonical, networkState, requested, cached, isRevoked, findPaired)
        if (alternates.isEmpty() || isRevoked(canonical) || !record.allows(canonical)) return alternates
        if (isLanOrigin(record, canonical) && !networkState.isLocalPhysical() && !networkState.needsVpnLanProbe()) {
            return alternates
        }
        return alternates + canonical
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
        if (record.effectiveRoutes().none { it.origin == active }) return emptyList()
        val routes = record.allowedRoutes()
        val skipLan = networkState.needsVpnLanProbe() && cached == RouteReachabilityCache.Entry.Unreachable
        val lan = if (skipLan) emptyList() else selectCandidates(record, active, networkState)
        val public = routes.filter { it.type != HostRouteType.LAN }.map { it.origin }
        val ordered = linkedSetOf<String>()
        requestedEntryOrigin?.takeIf { it in public || it in lan }?.let(ordered::add)
        (cached as? RouteReachabilityCache.Entry.Reachable)?.origin?.takeIf { it in lan }?.let(ordered::add)
        ordered.addAll(lan)
        ordered.addAll(public)
        return ordered.filter { origin ->
            origin != active && !isRevoked(origin) && RouteAccess.candidate(record, origin, findPaired(origin))
        }
    }

    /** True when [origin] is a LAN route of [record] (or a private address when no route is known). */
    fun isLanOrigin(record: HostRecord?, origin: String): Boolean {
        val normalized = HostUrlPolicy.normalizeHostOrigin(origin) ?: return false
        val route = record?.effectiveRoutes()?.firstOrNull { it.origin == normalized }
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
        val routes = host.effectiveRoutes()
        if (routes.none { it.origin == current }) return emptyList()
        return host.allowedRoutes().filter { it.type == HostRouteType.LAN && it.origin != current }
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
        val routes = host.effectiveRoutes()
        val activeRoute = routes.firstOrNull { it.origin == active }
        val activeIsLan = activeRoute?.type == HostRouteType.LAN ||
            HostUrlPolicy.isPrivateOrLoopbackHost(URI(active).host.orEmpty())
        if (!activeIsLan) return null
        return host.allowedRoutes()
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
