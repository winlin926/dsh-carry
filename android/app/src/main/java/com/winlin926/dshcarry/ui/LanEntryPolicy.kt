package com.winlin926.dshcarry.ui

import com.winlin926.dshcarry.engine.NetworkState
import com.winlin926.dshcarry.model.HostRecord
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
        // If canonical itself is a LAN address and we are off local Wi-Fi/Ethernet, also consider public routes.
        val canonicalIsLan = record.effectiveRoutes().firstOrNull { it.origin == canonical }?.type == HostRouteType.LAN ||
            HostUrlPolicy.isPrivateOrLoopbackHost(runCatching { URI(canonical).host }.getOrNull().orEmpty())
        if (canonicalIsLan && !networkState.isLocalPhysical()) {
            for (pub in publicCandidates(record, canonical, isRevoked)) {
                addIfEligible(pub)
            }
        }
        return ordered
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
        val preferred = host.preferredRouteOrigin?.let { HostUrlPolicy.normalizeHostOrigin(it) }
        val lanRoutes = routes
            .filter { it.type == HostRouteType.LAN }
            .mapNotNull { HostUrlPolicy.normalizeHostOrigin(it.origin) }
            .distinct()
        if (lanRoutes.isEmpty()) return emptyList()
        // Respect an explicit manual preference for a non-LAN route on the fast path.
        if (preferred != null && preferred !in lanRoutes) return emptyList()
        val ordered = ArrayList<String>(lanRoutes.size)
        if (preferred != null && preferred != current) {
            ordered.add(preferred)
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
