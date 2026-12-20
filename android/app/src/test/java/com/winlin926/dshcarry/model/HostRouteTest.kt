package com.winlin926.dshcarry.model

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class HostRouteTest {
    private fun host(origin: String, kind: String, routes: List<HostRoute> = emptyList()) =
        HostRecord(id = "h", name = "PC", origin = origin, kind = kind, fingerprint = "fp", lastUsedAt = 1L, routes = routes)

    @Test
    fun fallsBackToPrimaryOriginWhenNoRoutesWereAdvertised() {
        val record = host("http://192.168.1.10:43128", HostRecord.KIND_LAN)
        assertEquals(listOf(HostRoute(HostRouteType.LAN, record.origin)), record.effectiveRoutes())
    }

    @Test
    fun showsEveryOnlineRouteAndPutsFastestGreenFirst() {
        val lan = HostRoute(HostRouteType.LAN, "http://192.168.1.10:43128")
        val pub = HostRoute(HostRouteType.PUBLIC, "https://home-pc.winlin.dev")
        val record = host(pub.origin, HostRecord.KIND_GATEWAY, listOf(pub, lan))
        val view = record.routeView(
            mapOf(
                pub.origin to RouteProbe(RouteHealth.ONLINE, 42L),
                lan.origin to RouteProbe(RouteHealth.ONLINE, 11L),
            ),
        )
        assertEquals(RouteHealth.ONLINE, view.overall)
        assertEquals(lan.origin, view.fastest?.route?.origin)
        assertEquals(listOf(lan.origin, pub.origin), view.routes.map { it.route.origin })
        assertEquals(lan.origin, view.activeOrigin)
    }

    @Test
    fun keepsAllRouteBadgesWhileCheckingOrOffline() {
        val pub = HostRoute(HostRouteType.PUBLIC, "https://pc.example.com")
        val self = HostRoute(HostRouteType.SELF_HOSTED, "https://srv.example.com")
        val record = host(pub.origin, HostRecord.KIND_GATEWAY, listOf(pub, self))
        val checking = record.routeView(mapOf(pub.origin to RouteProbe(RouteHealth.CHECKING)))
        assertEquals(RouteHealth.CHECKING, checking.overall)
        assertNull(checking.fastest)
        assertEquals(2, checking.routes.size)
        val offline = record.routeView(
            mapOf(
                pub.origin to RouteProbe(RouteHealth.OFFLINE),
                self.origin to RouteProbe(RouteHealth.OFFLINE),
            ),
        )
        assertEquals(RouteHealth.OFFLINE, offline.overall)
        assertEquals(2, offline.routes.size)
    }
}
