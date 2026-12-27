package com.winlin926.dshcarry.ui

import com.winlin926.dshcarry.engine.NetworkState
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRoute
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
internal object LanEntryPolicy {
    // Same margin as LineSelector. Cross-origin changes must also win two separate rounds.
    fun worthNavigating(currentMs: Long, targetMs: Long): Boolean =
        currentMs - targetMs >= maxOf(3L, (currentMs + 9) / 10)

    enum class Reason { FASTER, FAILOVER, NEEDS_PAIRING }
    data class Choice(val origin: String, val latencyMs: Long, val reason: Reason)

    /** Probe without credentials. Only authorize stable winners, in latency order. */
    suspend fun chooseForSession(
        active: String,
        alternatives: List<String>,
        fingerprint: String,
        preferred: String?,
        directLatency: () -> Long?,
        probe: suspend (String) -> ProbeResult,
        authorize: suspend (String) -> RouteAccess.AuthCheckResult,
    ): Choice? {
        if (alternatives.isEmpty() || fingerprint.isBlank()) return null
        suspend fun measure(origin: String) = probe(origin).takeIf { it.matches(fingerprint) }?.latencyMs
        // A healthy manual choice needs no competing probes. An unavailable one can still fail over.
        if (preferred == active && (directLatency() != null || measure(active) != null)) return null
        if (directLatency()?.let { !worthNavigating(it, 0L) } == true) return null

        var reason = Reason.FAILOVER
        suspend fun round(targets: List<String>): List<Choice> = coroutineScope {
            val times = (targets + active).map { origin -> async { origin to measure(origin) } }.awaitAll().toMap()
            // The active document may already be using a faster WebRTC channel.
            val current = listOfNotNull(times[active], directLatency()).minOrNull()
            // Only two misses justify interrupting the user with a recovery prompt.
            if (current != null) reason = Reason.FASTER
            targets.mapNotNull { origin ->
                val ms = times[origin] ?: return@mapNotNull null
                if (current != null && (preferred == active || !worthNavigating(current, ms))) return@mapNotNull null
                Choice(origin, ms, reason)
            }
        }
        val first = round(alternatives)
        if (first.isEmpty()) return null
        delay(500L)
        val confirmed = round(first.map { it.origin })
            .sortedWith(compareBy<Choice> { it.origin != preferred }.thenBy { it.latencyMs })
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
        if (alternates.isEmpty() || isRevoked(canonical)) return alternates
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
        val routes = record.effectiveRoutes()
        if (routes.none { it.origin == active }) return emptyList()
        val skipLan = networkState.needsVpnLanProbe() && cached == RouteReachabilityCache.Entry.Unreachable
        val lan = if (skipLan) emptyList() else selectCandidates(record, active, networkState)
        val public = routes.filter { it.type != HostRouteType.LAN }.map { it.origin }
        val ordered = linkedSetOf<String>()
        requestedEntryOrigin?.let(HostUrlPolicy::normalizeHostOrigin)?.let(ordered::add)
        record.preferredRouteOrigin?.takeIf { it in lan || it in public }?.let(ordered::add)
        (cached as? RouteReachabilityCache.Entry.Reachable)?.origin?.takeIf { it in lan }?.let(ordered::add)
        ordered.addAll(lan)
        ordered.addAll(public)
        return ordered.filter { origin ->
            origin != active && !isRevoked(origin) && RouteAccess.candidate(record, origin, findPaired(origin))
        }
    }

    /**
     * The saved manual preference, but only while it still names a route of this host.
     * A stale value (route removed or re-advertised under another origin) is ignored.
     */
    fun livePreference(record: HostRecord?): HostRoute? {
        val host = record ?: return null
        val preferred = host.preferredRouteOrigin?.let { HostUrlPolicy.normalizeHostOrigin(it) } ?: return null
        return host.effectiveRoutes().firstOrNull { it.origin == preferred }
    }

    /**
     * True when the saved preference is a live non-LAN route that is also the canonical upstream
     * origin and no explicit entry was requested. That origin is tried first; LAN only serves as
     * the fallback after it fails, without overwriting the saved preference.
     */
    fun prefersUpstreamEntry(record: HostRecord?, canonical: String, requestedEntryOrigin: String?): Boolean {
        if (!requestedEntryOrigin.isNullOrBlank()) return false
        val preferred = livePreference(record) ?: return false
        if (preferred.type == HostRouteType.LAN) return false
        return preferred.origin == HostUrlPolicy.normalizeHostOrigin(canonical)
    }

    /** True when [origin] is a LAN route of [record] (or a private address when no route is known). */
    fun isLanOrigin(record: HostRecord?, origin: String): Boolean {
        val normalized = HostUrlPolicy.normalizeHostOrigin(origin) ?: return false
        val route = record?.effectiveRoutes()?.firstOrNull { it.origin == normalized }
        if (route != null) return route.type == HostRouteType.LAN
        return HostUrlPolicy.isPrivateOrLoopbackHost(URI(normalized).host.orEmpty())
    }

    /** Only an eligible manual choice can outrank the first verified response. */
    fun probePreference(record: HostRecord?, candidates: List<String>): (String) -> Boolean {
        val preferred = livePreference(record)?.origin?.takeIf { it in candidates }
        return { preferred == null || it == preferred }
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

    /**
     * Returns all candidate LAN origins ordered by preference:
     * 1. Explicit user-preferred LAN route (if any)
     * 2. HTTPS LAN routes (preserving desktop-advertised order, where preferredLanBase is first)
     * 3. HTTP LAN routes (preserving desktop-advertised order)
     *
     * Eligible on local physical networks (wifi/ethernet) as well as VPN over cellular/unknown
     * (where a short probe distinguishes remote-LAN VPNs like WireGuard/Tailscale from local proxies).
     */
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
        val preferred = host.preferredRouteOrigin?.let { HostUrlPolicy.normalizeHostOrigin(it) }
        return routes.filter { it.type == HostRouteType.LAN && it.origin != current }
            .map { it.origin }
            .sortedBy { if (it == preferred) 0 else if (it.startsWith("https://")) 1 else 2 }
    }

    /**
     * Returns the best non-LAN fallback origin (public gateway or self-hosted relay) when currently
     * on a LAN route, even if the host was originally paired over LAN.
     */
    fun publicFallbackOrigin(
        record: HostRecord?,
        activeOrigin: String,
        hostOrigin: String = "",
        isRevoked: (String) -> Boolean = { false },
    ): String? {
        val active = HostUrlPolicy.normalizeHostOrigin(activeOrigin) ?: return null
        val host = record
        if (host == null) {
            val canonical = HostUrlPolicy.normalizeHostOrigin(hostOrigin) ?: return null
            return if (active != canonical && canonical.startsWith("https://") && !isRevoked(canonical)) {
                canonical
            } else {
                null
            }
        }
        val routes = host.effectiveRoutes()
        val activeRoute = routes.firstOrNull { it.origin == active }
        val activeIsLan = activeRoute?.type == HostRouteType.LAN ||
            HostUrlPolicy.isPrivateOrLoopbackHost(URI(active).host.orEmpty())
        if (!activeIsLan) return null
        val preferred = host.preferredRouteOrigin?.let { HostUrlPolicy.normalizeHostOrigin(it) }
        return routes
            .filter { it.type != HostRouteType.LAN && it.origin != active && !isRevoked(it.origin) }
            .minByOrNull {
                when {
                    it.origin == preferred -> 0
                    it.origin == host.origin -> 1
                    it.type == HostRouteType.PUBLIC -> 2
                    else -> 3
                }
            }?.origin
    }
}
