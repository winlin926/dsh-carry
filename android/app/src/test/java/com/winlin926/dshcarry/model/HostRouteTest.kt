package com.winlin926.dshcarry.model

import com.winlin926.dshcarry.engine.NetworkState
import com.winlin926.dshcarry.ui.ConnectionPolicy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class HostRouteTest {
    private fun host(
        origin: String,
        kind: String,
        routes: List<HostRoute> = emptyList(),
    ) = HostRecord(
        id = "h",
        name = "PC",
        origin = origin,
        kind = kind,
        fingerprint = "fp",
        lastUsedAt = 1L,
        routes = routes,
    )

    @Test
    fun fallsBackToPrimaryOriginWhenNoRoutesWereAdvertised() {
        val record = host("http://192.168.1.10:43128", HostRecord.KIND_LAN)
        assertEquals(listOf(HostRoute(HostRouteType.LAN, record.origin)), record.effectiveRoutes)
    }

    @Test
    fun aFastUnrelatedAddressCannotWinTheRouteList() {
        val lan = HostRoute(HostRouteType.LAN, "http://192.168.1.10:43128")
        val pub = HostRoute(HostRouteType.PUBLIC, "https://pc.example.org")
        val record = host(pub.origin, HostRecord.KIND_GATEWAY, listOf(pub, lan))
        val readings = mapOf(
            lan.origin to RouteProbe(RouteHealth.ONLINE, 1L, "other"),
            pub.origin to RouteProbe(RouteHealth.ONLINE, 120L, "fp"),
        )
        val view = record.routeView(readings::get)
        assertEquals(pub.origin, view.activeOrigin)
        assertEquals(RouteHealth.OFFLINE, view.routes.last().health)
    }

    @Test
    fun showsEveryOnlineRouteAndPutsFastestGreenFirst() {
        val lan = HostRoute(HostRouteType.LAN, "http://192.168.1.10:43128")
        val pub = HostRoute(HostRouteType.PUBLIC, "https://home-pc.winlin.dev")
        val record = host(pub.origin, HostRecord.KIND_GATEWAY, listOf(pub, lan))
        val view = record.routeView { RouteProbe(RouteHealth.ONLINE, if (it == pub.origin) 42L else 11L) }
        assertEquals(RouteHealth.ONLINE, view.overall)
        assertEquals(lan.origin, view.fastest?.route?.origin)
        assertEquals(listOf(lan.origin, pub.origin), view.routes.map { it.route.origin })
        assertEquals(lan.origin, view.activeOrigin)
    }

    @Test
    fun legacyPreferencesRemainRecoverableAndNewRestrictionsFilterBeforeProbing() {
        val lan = HostRoute(HostRouteType.LAN, "http://192.168.1.10:43128")
        val pub = HostRoute(HostRouteType.PUBLIC, "https://pc.example.org")
        val pc = host(pub.origin, HostRecord.KIND_GATEWAY, listOf(pub, lan))
        for (old in listOf(null, "lan", "public", lan.origin, pub.origin)) {
            assertEquals(ConnectionMode.AUTO, ConnectionMode.fromWire(old))
        }
        for ((mode, allowed) in listOf(ConnectionMode.LAN_ONLY to lan, ConnectionMode.PUBLIC_ONLY to pub)) {
            val record = pc.copy(mode = mode)
            assertEquals(listOf(allowed), record.allowedRoutes)
            val read = mutableListOf<String>()
            val view = record.routeView { read.add(it); null }
            assertEquals(listOf(allowed.origin), read)
            assertEquals(allowed.origin, view.activeOrigin)
            assertNull(ConnectionPolicy.publicFallbackOrigin(record.copy(mode = ConnectionMode.LAN_ONLY), lan.origin))
            val budgets = ConnectionPolicy.launchProbeBudgets(record, pub.origin, NetworkState("wifi", false),
                lan.origin, null, { false }, { null })
            assertEquals(setOf(allowed.origin) - pub.origin, budgets.keys)
        }
    }

    @Test
    fun keepsAllRouteBadgesWhileCheckingOrOffline() {
        val pub = HostRoute(HostRouteType.PUBLIC, "https://pc.example.com")
        val self = HostRoute(HostRouteType.SELF_HOSTED, "https://srv.example.com")
        val record = host(pub.origin, HostRecord.KIND_GATEWAY, listOf(pub, self))
        val checking = record.routeView { if (it == pub.origin) RouteProbe() else null }
        assertEquals(RouteHealth.CHECKING, checking.overall)
        assertNull(checking.fastest)
        assertEquals(2, checking.routes.size)
        val offline = record.routeView { RouteProbe(RouteHealth.OFFLINE) }
        assertEquals(RouteHealth.OFFLINE, offline.overall)
        assertEquals(2, offline.routes.size)
    }

    @Test
    fun publicFallbackOriginWorksEvenWhenOriginallyPairedOverLan() {
        val lan = HostRoute(HostRouteType.LAN, "http://192.168.1.10:43128")
        val pub = HostRoute(HostRouteType.PUBLIC, "https://home-pc.example.com")
        val relay = HostRoute(HostRouteType.SELF_HOSTED, "https://relay.example.com")
        val lanPaired = host(lan.origin, HostRecord.KIND_LAN, listOf(lan, pub, relay))

        assertEquals(pub.origin, ConnectionPolicy.publicFallbackOrigin(lanPaired, lan.origin))
        assertNull(ConnectionPolicy.publicFallbackOrigin(lanPaired, pub.origin))
        assertEquals(
            relay.origin,
            ConnectionPolicy.publicFallbackOrigin(lanPaired, lan.origin, isRevoked = { it == pub.origin }),
        )
    }
}
