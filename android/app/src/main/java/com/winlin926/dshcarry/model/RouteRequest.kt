package com.winlin926.dshcarry.model

/** A mode switch tries the requested routes while the saved mode remains in effect until success. */
internal class RouteRequest(saved: HostRecord, mode: ConnectionMode = saved.mode) {
    private val savedMode = saved.mode
    val host = if (mode == savedMode) saved else saved.copy(mode = mode)

    /** Resolve against live routes after a probe, without accepting a replacement pairing or mode. */
    fun owner(records: Map<String, HostRecord>, target: String, discovering: Boolean = false): HostRecord? {
        val current = records[host.origin] ?: return null
        if (!current.samePairingAs(host) || current.mode != savedMode) return null
        if (discovering) {
            if (target == host.origin || !host.mode.allows(HostRouteType.LAN)) return null
        } else if (current.effectiveRoutes.none { it.origin == target && host.mode.allows(it.type) }) return null
        if ((discovering || target == current.recoveredLan) &&
            records.values.any { it.id != host.id && it.effectiveRoutes.any { route -> route.origin == target } }) return null
        return current
    }
}
