package com.winlin926.dshcarry.engine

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
    fun switchingBetweenTwoWifiNetworksNotifiesOnce() {
        val d = NetworkChangeDebouncer(500)
        d.baseline(NetworkChangePolicy.WIFI)
        assertTrue(d.onSignal(NetworkChangePolicy.WIFI, 100, networkChanged = true))
        assertFalse(d.onSignal(NetworkChangePolicy.WIFI, 150))
        assertTrue(d.shouldEmit(600))
        assertTrue(d.consume())
        assertFalse(d.consume())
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
    fun physicalAndVpnAreSeparatedAndCellularVpnDependsOnLanReachability() {
        val cellularVpn = NetworkChangePolicy.VPN or NetworkChangePolicy.CELLULAR
        val wifiVpn = NetworkChangePolicy.VPN or NetworkChangePolicy.WIFI

        assertEquals(NetworkState("cellular", true), NetworkChangePolicy.state(cellularVpn))
        assertEquals("""{"physical":"cellular","vpn":true}""", NetworkChangePolicy.state(cellularVpn).toJson())
        assertEquals(NetworkState("wifi", true), NetworkChangePolicy.state(wifiVpn))
        assertEquals("""{"physical":"wifi","vpn":true}""", NetworkChangePolicy.state(wifiVpn).toJson())

        assertTrue(NetworkChangePolicy.shouldPauseLan(NetworkChangePolicy.CELLULAR))
        assertTrue(NetworkChangePolicy.shouldPauseLan(NetworkChangePolicy.NONE))
        assertFalse(NetworkChangePolicy.shouldPauseLan(NetworkChangePolicy.WIFI or NetworkChangePolicy.CELLULAR))
        assertFalse(NetworkChangePolicy.shouldPauseLan(wifiVpn))

        // Cellular+VPN needs a short LAN reachability probe: WireGuard/Tailscale keeps LAN; Clash/AdGuard pauses LAN.
        assertTrue(NetworkChangePolicy.needsVpnLanProbe(cellularVpn))
        assertFalse(NetworkChangePolicy.needsVpnLanProbe(wifiVpn))
        assertFalse(NetworkChangePolicy.needsVpnLanProbe(NetworkChangePolicy.CELLULAR))
        assertFalse(NetworkChangePolicy.shouldPauseLan(cellularVpn, lanReachableOverVpn = true))
        assertTrue(NetworkChangePolicy.shouldPauseLan(cellularVpn, lanReachableOverVpn = false))
        assertEquals("cellular", NetworkChangePolicy.typeName(cellularVpn))
        assertEquals("wifi", NetworkChangePolicy.typeName(wifiVpn))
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
    fun networkTransportMaskDetectsWifiCellularAndVpnChanges() {
        assertEquals(NetworkChangePolicy.WIFI, NetworkChangePolicy.mask(true, false, false, false))
        assertEquals(NetworkChangePolicy.CELLULAR, NetworkChangePolicy.mask(false, true, false, false))
        assertEquals(
            NetworkChangePolicy.WIFI or NetworkChangePolicy.VPN,
            NetworkChangePolicy.mask(true, false, false, true),
        )
        assertEquals(NetworkChangePolicy.ETHERNET, NetworkChangePolicy.mask(false, false, true, false))
        assertEquals(NetworkChangePolicy.OTHER, NetworkChangePolicy.mask(false, false, false, false))
        assertEquals(NetworkChangePolicy.NONE, 0)
        assertEquals("wifi", NetworkChangePolicy.typeName(NetworkChangePolicy.WIFI))
        assertEquals("ethernet", NetworkChangePolicy.typeName(NetworkChangePolicy.ETHERNET))
        assertEquals("cellular", NetworkChangePolicy.typeName(NetworkChangePolicy.CELLULAR))
        assertEquals("vpn", NetworkChangePolicy.typeName(NetworkChangePolicy.VPN))
        assertEquals("none", NetworkChangePolicy.typeName(NetworkChangePolicy.NONE))
        assertEquals("wifi", NetworkChangePolicy.typeName(NetworkChangePolicy.WIFI or NetworkChangePolicy.CELLULAR))
        assertEquals("wifi", NetworkChangePolicy.typeName(NetworkChangePolicy.WIFI or NetworkChangePolicy.VPN))
    }

    @Test
    fun debouncerIgnoresBaselineAndSameTransport() {
        val debouncer = NetworkChangeDebouncer(500L)
        debouncer.baseline(NetworkChangePolicy.WIFI)
        assertFalse(debouncer.onSignal(NetworkChangePolicy.WIFI, 1_000L))
        assertFalse(debouncer.isDirty())
        assertFalse(debouncer.shouldEmit(2_000L))
    }

    @Test
    fun debouncerCoalescesTransportSwitchIntoOneEventAfter500ms() {
        val debouncer = NetworkChangeDebouncer(500L)
        debouncer.baseline(NetworkChangePolicy.WIFI)
        // Wi-Fi -> none -> cellular during handover: each change restarts the 500ms window.
        assertTrue(debouncer.onSignal(NetworkChangePolicy.NONE, 1_000L))
        assertTrue(debouncer.isDirty())
        assertFalse(debouncer.shouldEmit(1_499L))
        assertTrue(debouncer.onSignal(NetworkChangePolicy.CELLULAR, 1_200L))
        assertFalse(debouncer.shouldEmit(1_500L))
        assertFalse(debouncer.shouldEmit(1_699L))
        assertTrue(debouncer.shouldEmit(1_700L))
        assertTrue(debouncer.consume())
        assertFalse(debouncer.shouldEmit(2_000L))
        assertFalse(debouncer.consume())
    }

    @Test
    fun debouncerReemitsWhenTransportFlapsBackAndSupportsCancel() {
        val debouncer = NetworkChangeDebouncer(500L)
        debouncer.baseline(NetworkChangePolicy.WIFI)
        assertTrue(debouncer.onSignal(NetworkChangePolicy.CELLULAR, 10L))
        assertTrue(debouncer.onSignal(NetworkChangePolicy.WIFI, 20L))
        assertTrue(debouncer.shouldEmit(520L))
        assertTrue(debouncer.consume())
        assertTrue(debouncer.onSignal(NetworkChangePolicy.NONE, 1_000L))
        debouncer.cancel()
        assertFalse(debouncer.isDirty())
        assertFalse(debouncer.shouldEmit(5_000L))
    }

    @Test
    fun engineTimingConstantsMatchSpecification() {
        assertEquals(500L, SessionNetworkMonitor.NETWORK_DEBOUNCE_MS)
        assertEquals(180_000L, GeckoSessionEngine.SUSPEND_DELAY_MS)
    }

    @Test
    fun cookieMirrorMemoExtractsDshRcAndInvalidatesOnChangeOrClear() {
        assertNull(CookieMirrorMemo.extractDshRc(null))
        assertNull(CookieMirrorMemo.extractDshRc("   "))
        assertNull(CookieMirrorMemo.extractDshRc("other=1; dsh_rc=   "))
        assertEquals("tok-1", CookieMirrorMemo.extractDshRc("foo=bar; dsh_rc=tok-1; Path=/"))

        val from = "https://dsh.example"
        val to = "http://192.168.8.176:43128"
        val memo = CookieMirrorMemo()

        assertTrue(memo.canSkip(from, from, null, null))
        assertFalse(memo.canSkip(from, to, "foo=bar", "dsh_rc=tok-1"))
        assertTrue(memo.canSkip(from, to, "dsh_rc=tok-1", "other=1; dsh_rc=tok-1"))
        assertFalse(memo.canSkip(from, to, "dsh_rc=tok-1", "dsh_rc=old"))

        memo.recordMirrored(from, to, "dsh_rc=tok-1")
        assertTrue(memo.canSkip(from, to, "a=1; dsh_rc=tok-1", null))
        assertFalse(memo.canSkip(from, to, "dsh_rc=tok-2", null))

        memo.invalidateOrigin(from)
        assertFalse(memo.canSkip(from, to, "dsh_rc=tok-1", null))

        memo.recordMirrored(from, to, "dsh_rc=tok-1")
        assertTrue(memo.canSkip(from, to, "dsh_rc=tok-1", null))
        memo.invalidateOrigin(to)
        assertFalse(memo.canSkip(from, to, "dsh_rc=tok-1", null))
    }
}
