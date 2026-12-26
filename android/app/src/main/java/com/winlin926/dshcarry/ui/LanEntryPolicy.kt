package com.winlin926.dshcarry.ui

import com.winlin926.dshcarry.engine.NetworkState
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRoute
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.model.effectiveRoutes
import com.winlin926.dshcarry.net.HostUrlPolicy
import com.winlin926.dshcarry.net.RouteAccess
import com.winlin926.dshcarry.net.RouteReachabilityCache
import java.net.URI

/** Pure selection rules for native LAN fast entry and public fallback routing. */
internal object LanEntryPolicy {
    fun alternateEntries(
        record: HostRecord,
        canonical: String,
        networkState: NetworkState,
        requestedEntryOrigin: String?,
        cached: RouteReachabilityCache.Entry?,
        isRevoked: (String) -> Boolean,
        findPaired: (String) -> HostRecord?,
    ): List<String> {
        val ordered = ArrayList<String>()
        fun addIfEligible(candidate: String?) {
            val normalized = candidate?.let { HostUrlPolicy.normalizeHostOrigin(it) } ?: return
            if (normalized == canonical || normalized in ordered) return
            if (isRevoked(normalized)) return
            if (!RouteAccess.candidate(record, normalized, findPaired(normalized))) return
            ordered.add(normalized)
        }
        addIfEligible(requestedEntryOrigin)
        val preferred = record.preferredRouteOrigin
        if (preferred != null && preferred != canonical &&
            record.effectiveRoutes().any { it.origin == preferred && it.type != HostRouteType.LAN }
        ) {
            addIfEligible(preferred)
        }
        val skipLanForCachedVpn = networkState.needsVpnLanProbe() && cached == RouteReachabilityCache.Entry.Unreachable
        if (!skipLanForCachedVpn) {
            val cachedOrigin = (cached as? RouteReachabilityCache.Entry.Reachable)?.origin
            val lanCandidates = selectCandidates(
                record = record,
                currentOrigin = canonical,
                networkState = networkState,
                pairingLaunch = false,
            )
            if (preferred !in lanCandidates && cachedOrigin != null && cachedOrigin in lanCandidates) {
                addIfEligible(cachedOrigin)
            }
            for (lan in lanCandidates) addIfEligible(lan)
        }
        // A LAN canonical always keeps its public routes as fallbacks: off local networks they are the
        // only way in, on local Wi-Fi they wait behind LAN candidates via [lanFirstPreference].
        val canonicalIsLan = record.effectiveRoutes().firstOrNull { it.origin == canonical }?.type == HostRouteType.LAN ||
            HostUrlPolicy.isPrivateOrLoopbackHost(runCatching { URI(canonical).host }.getOrNull().orEmpty())
        // Public routes stay behind LAN candidates on local networks: they are fallbacks for a dead or
        // unauthorized LAN entry, never a reason to skip LAN when it works (see [lanFirstPreference]).
        if (canonicalIsLan) {
            for (pub in publicCandidates(record, canonical, isRevoked)) {
                addIfEligible(pub)
            }
        }
        return ordered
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
        return HostUrlPolicy.isPrivateOrLoopbackHost(runCatching { URI(normalized).host }.getOrNull().orEmpty())
    }

    /**
     * Probe winner preference on a local physical network. A live manual preference for a public route
     * that is being probed wins first and LAN is only its fallback. Otherwise an authorized LAN entry
     * outranks a public fallback that merely answered its probe first. Off local networks, or when only
     * one kind is present, arrival order wins.
     */
    fun lanFirstPreference(record: HostRecord?, candidates: List<String>, networkState: NetworkState): (String) -> Boolean {
        if (!networkState.isLocalPhysical()) return { true }
        val preferred = livePreference(record)
        if (preferred != null && preferred.type != HostRouteType.LAN && preferred.origin in candidates) {
            return { it == preferred.origin }
        }
        val lan = candidates.filter { isLanOrigin(record, it) }.toSet()
        if (lan.isEmpty() || lan.size == candidates.size) return { true }
        return { it in lan }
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
        pairingLaunch: Boolean = false,
    ): List<String> {
        if (pairingLaunch) return emptyList()
        if (!networkState.isLocalPhysical() && !networkState.needsVpnLanProbe()) return emptyList()
        val current = HostUrlPolicy.normalizeHostOrigin(currentOrigin) ?: return emptyList()
        val host = record ?: return emptyList()
        val routes = host.effectiveRoutes()
        if (routes.none { it.origin == current }) return emptyList()
        // Only a live LAN preference reorders candidates. A public preference or a stale value keeps the
        // default order: LAN routes remain available as temporary fallbacks and are never saved back.
        val preferredLan = livePreference(host)?.takeIf { it.type == HostRouteType.LAN }?.origin
        val lanRoutes = routes
            .filter { it.type == HostRouteType.LAN }
            .mapNotNull { HostUrlPolicy.normalizeHostOrigin(it.origin) }
            .distinct()
        if (lanRoutes.isEmpty()) return emptyList()
        val ordered = ArrayList<String>(lanRoutes.size)
        if (preferredLan != null && preferredLan != current) {
            ordered.add(preferredLan)
        }
        for (lan in lanRoutes) {
            if (lan != current && lan.startsWith("https://") && lan !in ordered) ordered.add(lan)
        }
        for (lan in lanRoutes) {
            if (lan != current && !lan.startsWith("https://") && lan !in ordered) ordered.add(lan)
        }
        return ordered
    }

    /** Convenience single-target selector kept for compatibility with existing callers/tests. */
    fun select(
        record: HostRecord?,
        currentOrigin: String,
        networkType: String,
        pairingLaunch: Boolean = false,
    ): String? {
        if (networkType != "wifi") return null
        return selectCandidates(
            record = record,
            currentOrigin = currentOrigin,
            networkState = NetworkState.fromLegacyType(networkType),
            pairingLaunch = pairingLaunch,
        ).firstOrNull()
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
            HostUrlPolicy.isPrivateOrLoopbackHost(runCatching { java.net.URI(active).host ?: "" }.getOrDefault(""))
        if (!activeIsLan) return null
        val nonLan = routes.filter { it.type != HostRouteType.LAN && it.origin != active && !isRevoked(it.origin) }
        if (nonLan.isEmpty()) return null
        val preferred = host.preferredRouteOrigin?.let { HostUrlPolicy.normalizeHostOrigin(it) }
        if (preferred != null) {
            nonLan.firstOrNull { it.origin == preferred }?.let { return it.origin }
        }
        nonLan.firstOrNull { it.origin == host.origin }?.let { return it.origin }
        nonLan.firstOrNull { it.type == HostRouteType.PUBLIC }?.let { return it.origin }
        return nonLan.first().origin
    }

    /**
     * Returns ordered alternate non-LAN routes for a LAN-paired host when on cellular/offline LAN.
     */
    fun publicCandidates(
        record: HostRecord?,
        currentOrigin: String,
        isRevoked: (String) -> Boolean = { false },
    ): List<String> {
        val current = HostUrlPolicy.normalizeHostOrigin(currentOrigin) ?: return emptyList()
        val host = record ?: return emptyList()
        val nonLan = host.effectiveRoutes()
            .filter { it.type != HostRouteType.LAN && it.origin != current && !isRevoked(it.origin) }
        if (nonLan.isEmpty()) return emptyList()
        val preferred = host.preferredRouteOrigin?.let { HostUrlPolicy.normalizeHostOrigin(it) }
        val ordered = ArrayList<String>(nonLan.size)
        if (preferred != null) {
            nonLan.firstOrNull { it.origin == preferred }?.let { ordered.add(it.origin) }
        }
        nonLan.firstOrNull { it.origin == host.origin }?.let { if (it.origin !in ordered) ordered.add(it.origin) }
        for (route in nonLan) {
            if (route.type == HostRouteType.PUBLIC && route.origin !in ordered) ordered.add(route.origin)
        }
        for (route in nonLan) {
            if (route.origin !in ordered) ordered.add(route.origin)
        }
        return ordered
    }
}
