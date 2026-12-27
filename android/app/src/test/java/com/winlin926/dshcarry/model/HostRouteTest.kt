package com.winlin926.dshcarry.model

import com.winlin926.dshcarry.engine.NetworkState
import com.winlin926.dshcarry.ui.LanEntryPolicy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class HostRouteTest {
    private fun host(
        origin: String,
        kind: String,
        routes: List<HostRoute> = emptyList(),
        preferredRouteOrigin: String? = null,
    ) = HostRecord(
        id = "h",
        name = "PC",
        origin = origin,
        kind = kind,
        fingerprint = "fp",
        lastUsedAt = 1L,
        routes = routes,
        preferredRouteOrigin = preferredRouteOrigin,
    )

    @Test
    fun fallsBackToPrimaryOriginWhenNoRoutesWereAdvertised() {
        val record = host("http://192.168.1.10:43128", HostRecord.KIND_LAN)
        assertEquals(listOf(HostRoute(HostRouteType.LAN, record.origin)), record.effectiveRoutes())
    }

    @Test
    fun aFastUnrelatedAddressCannotWinTheRouteList() {
        val lan = HostRoute(HostRouteType.LAN, "http://192.168.1.10:43128")
        val pub = HostRoute(HostRouteType.PUBLIC, "https://pc.example.org")
        val record = host(pub.origin, HostRecord.KIND_GATEWAY, listOf(pub, lan), lan.origin)
        val view = record.routeView(mapOf(
            lan.origin to RouteProbe(RouteHealth.ONLINE, 1L, "other"),
            pub.origin to RouteProbe(RouteHealth.ONLINE, 120L, "fp"),
        ))
        assertEquals(pub.origin, view.activeOrigin)
        assertEquals(RouteHealth.OFFLINE, view.routes.last().health)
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
    fun honorsPreferredRouteOriginWhenReachableAndFallsBackWhenOffline() {
        val lan = HostRoute(HostRouteType.LAN, "http://192.168.1.10:43128")
        val pub = HostRoute(HostRouteType.PUBLIC, "https://home-pc.winlin.dev")
        val preferredPublic = host(pub.origin, HostRecord.KIND_GATEWAY, listOf(pub, lan), preferredRouteOrigin = pub.origin)

        val bothOnline = preferredPublic.routeView(
            mapOf(
                pub.origin to RouteProbe(RouteHealth.ONLINE, 42L),
                lan.origin to RouteProbe(RouteHealth.ONLINE, 11L),
            ),
        )
        assertEquals(pub.origin, bothOnline.activeOrigin)
        // A manual public preference keeps LAN available as the temporary fallback candidate.
        assertEquals(listOf(lan.origin), LanEntryPolicy.selectCandidates(preferredPublic, pub.origin, NetworkState("wifi", false)))
        assertEquals(pub.origin, preferredPublic.preferredRouteOrigin)

        val preferredOffline = preferredPublic.routeView(
            mapOf(
                pub.origin to RouteProbe(RouteHealth.OFFLINE),
                lan.origin to RouteProbe(RouteHealth.ONLINE, 11L),
            ),
        )
        assertEquals(lan.origin, preferredOffline.activeOrigin)

        val preferredLan = host(pub.origin, HostRecord.KIND_GATEWAY, listOf(pub, lan), preferredRouteOrigin = lan.origin)
        assertEquals(listOf(lan.origin), LanEntryPolicy.selectCandidates(preferredLan, pub.origin, NetworkState("wifi", false)))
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

    @Test
    fun preferredRouteFallsBackTemporarilyWhenUnknownOrCheckingWithoutOverwritingPreference() {
        val lan = HostRoute(HostRouteType.LAN, "http://192.168.1.10:43128")
        val pub = HostRoute(HostRouteType.PUBLIC, "https://home-pc.example.com")
        val record = host(pub.origin, HostRecord.KIND_GATEWAY, listOf(pub, lan), preferredRouteOrigin = lan.origin)

        val unknownPreferred = record.routeView(
            mapOf(
                lan.origin to RouteProbe(RouteHealth.UNKNOWN),
                pub.origin to RouteProbe(RouteHealth.ONLINE, 35L, "fp"),
            ),
        )
        assertEquals(pub.origin, unknownPreferred.activeOrigin)
        assertEquals(lan.origin, record.preferredRouteOrigin)

        val checkingPreferred = record.routeView(
            mapOf(
                lan.origin to RouteProbe(RouteHealth.CHECKING),
                pub.origin to RouteProbe(RouteHealth.ONLINE, 35L, "fp"),
            ),
        )
        assertEquals(pub.origin, checkingPreferred.activeOrigin)
        assertEquals(lan.origin, record.preferredRouteOrigin)
    }

    @Test
    fun publicFallbackOriginWorksEvenWhenOriginallyPairedOverLan() {
        val lan = HostRoute(HostRouteType.LAN, "http://192.168.1.10:43128")
        val pub = HostRoute(HostRouteType.PUBLIC, "https://home-pc.example.com")
        val relay = HostRoute(HostRouteType.SELF_HOSTED, "https://relay.example.com")
        val lanPaired = host(lan.origin, HostRecord.KIND_LAN, listOf(lan, pub, relay))

        assertEquals(pub.origin, LanEntryPolicy.publicFallbackOrigin(lanPaired, lan.origin))
        assertNull(LanEntryPolicy.publicFallbackOrigin(lanPaired, pub.origin))
        assertEquals(
            relay.origin,
            LanEntryPolicy.publicFallbackOrigin(lanPaired, lan.origin, isRevoked = { it == pub.origin }),
        )
        assertEquals(
            relay.origin,
            LanEntryPolicy.publicFallbackOrigin(lanPaired.copy(preferredRouteOrigin = relay.origin), lan.origin),
        )
    }
}
