package com.winlin926.dshcarry.model

import com.winlin926.dshcarry.net.HostUrlPolicy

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

        fun forHost(kind: String, origin: String): HostRouteType {
            val host = try { java.net.URI(origin).host ?: "" } catch (_: Exception) { "" }
            return when {
                kind == HostRecord.KIND_SERVICE -> SELF_HOSTED
                kind == HostRecord.KIND_LAN || HostUrlPolicy.isPrivateOrLoopbackHost(host) -> LAN
                else -> PUBLIC
            }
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

fun sanitizeRoutes(routes: List<HostRoute>?): List<HostRoute> {
    if (routes.isNullOrEmpty()) return emptyList()
    val seen = LinkedHashSet<String>()
    val out = ArrayList<HostRoute>()
    for (route in routes) {
        val origin = HostUrlPolicy.normalizeHostOrigin(route.origin) ?: continue
        if (seen.add(origin)) out.add(HostRoute(route.type, origin))
        if (out.size >= MAX_HOST_ROUTES) break
    }
    return out
}

const val MAX_HOST_ROUTES = 8

fun HostRecord.effectiveRoutes(): List<HostRoute> {
    val declared = sanitizeRoutes(routes)
    if (declared.any { it.origin == origin }) return declared
    return listOf(HostRoute(HostRouteType.forHost(kind, origin), origin)) + declared
}

fun HostRecord.allowedRoutes() = effectiveRoutes().filter { mode.allows(it.type) }

fun HostRecord.routeView(probes: Map<String, RouteProbe>): HostRouteView {
    val states = allowedRoutes().map { route ->
        val probe = probes[route.origin] ?: RouteProbe()
        val mismatch = probe.fingerprint != null &&
            (fingerprint != null || route.origin != origin) && probe.fingerprint != fingerprintFor(route.origin)
        if (mismatch) HostRouteState(route, RouteHealth.OFFLINE, null)
        else HostRouteState(route, probe.health, probe.latencyMs)
    }
    val fastest = states
        .filter { it.health == RouteHealth.ONLINE && it.latencyMs != null }
        .minByOrNull { it.latencyMs ?: Long.MAX_VALUE }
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
