package com.winlin926.dshcarry.ui

import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.model.effectiveRoutes
import com.winlin926.dshcarry.net.HostUrlPolicy

/** Pure selection rule for the native Wi-Fi LAN fast entry. */
internal object LanEntryPolicy {
    fun select(
        record: HostRecord?,
        currentOrigin: String,
        networkType: String,
        pairingLaunch: Boolean = false,
    ): String? {
        if (pairingLaunch || networkType != "wifi") return null
        val current = HostUrlPolicy.normalizeHostOrigin(currentOrigin) ?: return null
        val host = record ?: return null
        val routes = host.effectiveRoutes()
        if (routes.none { it.origin == current }) return null
        val route = routes.firstOrNull { it.type == HostRouteType.LAN } ?: return null
        val lan = HostUrlPolicy.normalizeHostOrigin(route.origin) ?: return null
        // Respect an explicit manual preference for a non-LAN route.
        val preferred = host.preferredRouteOrigin?.let { HostUrlPolicy.normalizeHostOrigin(it) }
        if (preferred != null && preferred != lan) return null
        return lan.takeIf { it != current }
    }
}
