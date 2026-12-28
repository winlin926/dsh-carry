package com.winlin926.dshcarry.model

import com.winlin926.dshcarry.net.HostUrlPolicy
import org.json.JSONArray

enum class ConnectionMode(val wire: String) {
    AUTO("auto"), LAN_ONLY("lan-only"), PUBLIC_ONLY("public-only");

    fun allows(type: HostRouteType) = when (this) {
        AUTO -> true
        LAN_ONLY -> type == HostRouteType.LAN
        PUBLIC_ONLY -> type != HostRouteType.LAN
    }

    companion object {
        // Old origin pins allowed failover. Never turn one into an exclusive restriction.
        fun fromWire(value: String?) = entries.firstOrNull { it.wire == value } ?: AUTO
    }
}

enum class HostRouteType(val wire: String) {
    LAN("lan"),
    PUBLIC("public"),
    SELF_HOSTED("selfhost");

    companion object {
        fun fromWire(raw: String?): HostRouteType? = when (raw?.trim()?.lowercase()) {
            "lan" -> LAN
            "public", "gateway", "quick" -> PUBLIC
            "selfhost", "service", "relay" -> SELF_HOSTED
            else -> null
        }

        fun forHost(kind: String, origin: String): HostRouteType = when {
            kind == HostRecord.KIND_SERVICE -> SELF_HOSTED
            kind == HostRecord.KIND_LAN || HostUrlPolicy.isPrivateOrLoopbackHost(java.net.URI(origin).host) -> LAN
            else -> PUBLIC
        }
    }
}

data class HostRoute(val type: HostRouteType, val origin: String)

enum class RouteHealth { CHECKING, ONLINE, OFFLINE, UNKNOWN }

data class RouteProbe(
    val health: RouteHealth = RouteHealth.CHECKING,
    val latencyMs: Long? = null,
    val fingerprint: String? = null,
)

data class HostRouteState(val route: HostRoute, val health: RouteHealth, val latencyMs: Long?)

data class HostRouteView(
    val routes: List<HostRouteState>,
    val fastest: HostRouteState?,
    val overall: RouteHealth,
    val activeOrigin: String,
)

const val MAX_HOST_ROUTES = 8

/** Only decoded origins enter a HostRecord. Both disk and discovery use the same wire format. */
fun parseHostRoutes(array: JSONArray?): List<HostRoute> {
    if (array == null) return emptyList()
    val routes = linkedMapOf<String, HostRoute>()
    for (i in 0 until array.length()) {
        val item = array.optJSONObject(i) ?: continue
        val type = HostRouteType.fromWire(item.optString("type")) ?: continue
        val origin = HostUrlPolicy.normalizeHostOrigin(item.optString("origin")) ?: continue
        routes.putIfAbsent(origin, HostRoute(type, origin))
        if (routes.size == MAX_HOST_ROUTES) break
    }
    return routes.values.toList()
}

fun List<HostRoute>.distinctRoutes() = distinctBy { it.origin }.take(MAX_HOST_ROUTES)

fun HostRecord.routeView(probes: Map<String, RouteProbe>): HostRouteView {
    val states = allowedRoutes.map { route ->
        val probe = probes[route.origin] ?: RouteProbe()
        val mismatch = probe.fingerprint != null &&
            (fingerprint != null || route.origin != origin) && probe.fingerprint != fingerprintFor(route.origin)
        if (mismatch) HostRouteState(route, RouteHealth.OFFLINE, null)
        else HostRouteState(route, probe.health, probe.latencyMs)
    }
    val fastest = states
        .filter { it.health == RouteHealth.ONLINE && it.latencyMs != null }
        .minByOrNull { it.latencyMs!! }
    val ordered = if (fastest != null) {
        listOf(fastest) + states.filter { it.route.origin != fastest.route.origin }
    } else {
        states
    }
    val overall = when {
        fastest != null -> RouteHealth.ONLINE
        states.any { it.health == RouteHealth.CHECKING } -> RouteHealth.CHECKING
        states.any { it.health == RouteHealth.UNKNOWN } -> RouteHealth.UNKNOWN
        else -> RouteHealth.OFFLINE
    }
    val activeOrigin = fastest?.route?.origin ?: states.firstOrNull()?.route?.origin.orEmpty()
    return HostRouteView(
        routes = ordered,
        fastest = fastest,
        overall = overall,
        activeOrigin = activeOrigin,
    )
}
