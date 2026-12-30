package com.winlin926.dshcarry.engine

import android.content.ComponentCallbacks2
import com.winlin926.dshcarry.net.RouteReachabilityCache
import java.util.concurrent.atomic.AtomicLong
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class GeckoSessionEnginePolicyTest {
    @Test
    fun bridgeAndRouteMayCompleteInEitherOrderButNavigateOnlyOnce() {
        for (route in listOf(null, "http://192.168.1.5")) {
            for (bridgeFirst in listOf(true, false)) {
                val loads = mutableListOf<String?>()
                val launch = InitialNavigation { loads.add(it) }
                if (bridgeFirst) launch.bridgeReady() else launch.routeReady(route)
                assertTrue(loads.isEmpty())
                if (bridgeFirst) launch.routeReady(route) else launch.bridgeReady()
                launch.routeReady("http://192.168.1.6")
                launch.bridgeReady()
                assertEquals(listOf(route), loads)
            }
        }
    }

    @Test
    fun userAgentAppendsDshCarryVersionToStandardMobileUa() {
        assertEquals(
            "Mozilla/5.0 (Android 15; Mobile; rv:150.0) Gecko/150.0 Firefox/150.0 DshCarry/0.1.0",
            GeckoUserAgent.build("15", "0.1.0"),
        )
        assertEquals(
            "Mozilla/5.0 (Android 14; Mobile; rv:150.0) Gecko/150.0 Firefox/150.0 DshCarry/2.3.4",
            GeckoUserAgent.build(" 14 ", " 2.3.4 "),
        )
        assertTrue(GeckoUserAgent.build("", "").endsWith(" DshCarry/0.0.0"))
    }

    @Test
    fun bootStageParsesWireNamesCaseInsensitively() {
        assertEquals(BootStage.CONNECTING, BootStage.fromWire("connecting"))
        assertEquals(BootStage.UPDATING, BootStage.fromWire(" updating "))
        assertEquals(BootStage.OPENING, BootStage.fromWire("OPENING"))
        assertEquals(BootStage.READY, BootStage.fromWire("ready"))
        assertEquals(BootStage.FAILED, BootStage.fromWire("failed"))
        assertNull(BootStage.fromWire("done"))
        assertNull(BootStage.fromWire(null))
        assertNull(BootStage.fromWire(""))
    }

    @Test
    fun bootStateNormalizationClampsProgressAndSanitizesLabel() {
        val low = BootStatePayload.normalize(BootStage.UPDATING, -0.4f, "  正在更新界面组件…  ")
        assertEquals(BootStage.UPDATING, low.stage)
        assertEquals(0f, low.progress!!, 0f)
        assertEquals("正在更新界面组件…", low.label)

        val high = BootStatePayload.normalize(BootStage.OPENING, 1.8f, "line1\nline2\u0007")
        assertEquals(1f, high.progress!!, 0f)
        assertEquals("line1 line2", high.label)

        val unknown = BootStatePayload.normalize(BootStage.CONNECTING, Float.NaN, "   ")
        assertNull(unknown.progress)
        assertNull(unknown.label)
        assertNull(BootStatePayload.normalize(BootStage.READY, null, null).progress)
    }

    @Test
    fun bootStateLabelIsBounded() {
        val state = BootStatePayload.normalize(BootStage.UPDATING, 0.5f, "x".repeat(300))
        assertEquals(80, state.label!!.length)
        assertEquals(0.5f, state.progress!!, 0f)
    }

    @Test
    fun bootStateCarriesClampedModuleCountsForTheSingleLineCaption() {
        val parsed = BootStatePayload.normalize(BootStage.UPDATING, 0.5f, null, done = 107, total = 116)
        assertEquals(107, parsed.done)
        assertEquals(116, parsed.total)
        val clamped = BootStatePayload.normalize(BootStage.UPDATING, 0.5f, null, done = 130, total = 116)
        assertEquals(116, clamped.done)
        assertEquals(116, clamped.total)
        assertNull(BootStatePayload.normalize(BootStage.UPDATING, 0.5f, null, done = 2, total = 0).total)
    }

    @Test
    fun bootPayloadParserRejectsBlankAndMalformedTextWithoutThrowing() {
        assertNull(BootStatePayload.parse(null))
        assertNull(BootStatePayload.parse("   "))
        assertNull(BootStatePayload.parse("{not-json"))
    }

    @Test
    fun onlyOfflineAndPlainCellularPauseLanImmediately() {
        assertTrue(NetworkState.NONE.shouldPauseLan())
        assertTrue(NetworkState("cellular", false).shouldPauseLan())
        val vpn = NetworkState("cellular", true)
        assertFalse(vpn.shouldPauseLan())
        assertTrue(vpn.needsVpnLanProbe())
        assertEquals("cellular", vpn.legacyType())
        assertFalse(NetworkState("wifi", true).needsVpnLanProbe())
    }

    @Test
    fun routeReachabilityCacheIsolatesPhysicalAndVpnCombinations() {
        val clock = AtomicLong(1_000L)
        val cache = RouteReachabilityCache(ttlMs = 300_000L, nowMs = { clock.get() })
        val host = "https://pc.example.com"
        val lan = "http://192.168.1.10:43128"
        val wifi = NetworkState("wifi", false)
        val wifiVpn = NetworkState("wifi", true)
        val cellularVpn = NetworkState("cellular", true)

        cache.recordReachable(host, wifiVpn, lan)
        cache.recordUnreachable(host, cellularVpn)

        assertEquals(RouteReachabilityCache.Entry.Reachable(lan), cache.get(host, wifiVpn))
        assertEquals(RouteReachabilityCache.Entry.Unreachable, cache.get(host, cellularVpn))
        assertNull(cache.get(host, wifi))

        // Expires after TTL.
        clock.addAndGet(300_001L)
        assertNull(cache.get(host, wifiVpn))
        assertNull(cache.get(host, cellularVpn))

        // Invalidation clears all buckets for the host.
        cache.recordReachable(host, wifi, lan)
        cache.recordUnreachable(host, cellularVpn)
        cache.invalidateHost(host)
        assertNull(cache.get(host, wifi))
        assertNull(cache.get(host, cellularVpn))
    }

    @Test
    fun cachedShellNavigationLoadsImmediatelyOnBridgeReadyAndDeliversParallelRoute() {
        val canonical = "https://pc.example.com"
        val fastLan = "http://192.168.1.10:43128"

        // Bridge finishes first -> loads canonical immediately without waiting for routeReady().
        val loads1 = mutableListOf<String?>()
        val parallel1 = mutableListOf<String?>()
        val nav1 = InitialNavigation(cachedShellOrigin = canonical, onRouteResolved = parallel1::add) { loads1.add(it) }
        nav1.bridgeReady()
        assertEquals(listOf(canonical), loads1)
        assertTrue(parallel1.isEmpty())
        nav1.routeReady(fastLan)
        assertEquals(listOf(canonical), loads1)
        assertEquals(listOf(fastLan), parallel1)

        // Route finishes first -> delivered to parallel callback, bridgeReady still loads canonical once.
        val loads2 = mutableListOf<String?>()
        val parallel2 = mutableListOf<String?>()
        val nav2 = InitialNavigation(cachedShellOrigin = canonical, onRouteResolved = parallel2::add) { loads2.add(it) }
        nav2.routeReady(fastLan)
        assertTrue(loads2.isEmpty())
        assertEquals(listOf(fastLan), parallel2)
        nav2.bridgeReady()
        assertEquals(listOf(canonical), loads2)
    }

    @Test
    fun parkedSessionRetains20MinutesButReleasesOnBackgroundOrCriticalTrim() {
        assertEquals(20 * 60_000L, ParkedSession.RETENTION_MS)
        @Suppress("DEPRECATION")
        val keepLevels = listOf(
            ComponentCallbacks2.TRIM_MEMORY_RUNNING_MODERATE,
            ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW,
            ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN,
        )
        for (level in keepLevels) {
            assertFalse("level $level must not wipe ParkedSession", ParkedSession.shouldClearOnTrimMemory(level))
        }
        @Suppress("DEPRECATION")
        val clearLevels = listOf(
            ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL,
            ComponentCallbacks2.TRIM_MEMORY_BACKGROUND,
            ComponentCallbacks2.TRIM_MEMORY_MODERATE,
            ComponentCallbacks2.TRIM_MEMORY_COMPLETE,
            ComponentCallbacks2.TRIM_MEMORY_COMPLETE + 20,
        )
        for (level in clearLevels) {
            assertTrue("level $level must wipe ParkedSession", ParkedSession.shouldClearOnTrimMemory(level))
        }
    }

    @Test
    fun engineTimingConstantsMatchSpecification() {
        assertEquals(500L, SessionNetworkMonitor.NETWORK_DEBOUNCE_MS)
        assertEquals(180_000L, GeckoSessionEngine.SUSPEND_DELAY_MS)
    }

}
