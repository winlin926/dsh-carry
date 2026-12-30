package com.winlin926.dshcarry.data

import com.winlin926.dshcarry.model.ConnectionMode
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRoute
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.ui.formatCacheSize
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AppPreferencesTest {
    @Test
    fun parsesWireThemeModesWithSafeSystemFallback() {
        assertEquals(AppThemeMode.SYSTEM, AppThemeMode.fromWire(null))
        assertEquals(AppThemeMode.SYSTEM, AppThemeMode.fromWire(""))
        assertEquals(AppThemeMode.SYSTEM, AppThemeMode.fromWire("unknown"))
        assertEquals(AppThemeMode.SYSTEM, AppThemeMode.fromWire("system"))
        assertEquals(AppThemeMode.LIGHT, AppThemeMode.fromWire("light"))
        assertEquals(AppThemeMode.DARK, AppThemeMode.fromWire("DARK"))
    }

    @Test
    fun resolvesEffectiveDarkThemeAcrossAllModes() {
        assertFalse(AppThemePolicy.resolveDarkTheme(AppThemeMode.SYSTEM, systemDark = false))
        assertTrue(AppThemePolicy.resolveDarkTheme(AppThemeMode.SYSTEM, systemDark = true))
        assertFalse(AppThemePolicy.resolveDarkTheme(AppThemeMode.LIGHT, systemDark = true))
        assertFalse(AppThemePolicy.resolveDarkTheme(AppThemeMode.LIGHT, systemDark = false))
        assertTrue(AppThemePolicy.resolveDarkTheme(AppThemeMode.DARK, systemDark = false))
        assertTrue(AppThemePolicy.resolveDarkTheme(AppThemeMode.DARK, systemDark = true))
    }

    @Test
    fun formatsCacheSizesCleanly() {
        assertEquals("0 MB", formatCacheSize(-10L))
        assertEquals("0 MB", formatCacheSize(0L))
        assertEquals("11.7 KB", formatCacheSize(12_000L))
        assertEquals("1.5 MB", formatCacheSize((1.5 * 1024 * 1024).toLong()))
        assertEquals("24.6 MB", formatCacheSize((24.6 * 1024 * 1024).toLong()))
    }

    @Test
    fun cacheSelectionGroupsRoutesButNeverIncludesAnotherPortOrASharedOrigin() {
        val lan = HostRoute(HostRouteType.LAN, "http://192.168.1.5:1234")
        val relay = HostRoute(HostRouteType.SELF_HOSTED, "https://shared.example")
        val a = HostRecord("a", "PC", "https://pc.example:8001", HostRecord.KIND_GATEWAY,
            routes = listOf(lan, relay), mode = ConnectionMode.PUBLIC_ONLY)
        val b = a.copy(id = "b", origin = "https://pc.example:8002", routes = listOf(relay))
        val oldAddress = "http://192.168.1.5:1233"
        val (first, second, shared) = cacheOwners(listOf(a, b), setOf(a.origin, oldAddress))
        assertEquals(setOf(a.origin, lan.origin), first.origins)
        assertEquals(setOf(b.origin), second.origins)
        assertEquals(setOf(relay.origin, oldAddress), shared.origins)
        val size = CacheSize(10, 20, 3)
        val initial = CacheUsage(mapOf(first to size, second to size, shared to CacheSize(7)))
        val result = CacheSelection(first, setOf(CacheKind.WEB)).remaining(initial)
        assertEquals(CacheSize(0, 20, 3), result.size(first))
        assertEquals(size, result.size(second))
        assertEquals(CacheSize(7), result.size(shared))
        assertEquals(CacheSize(17, 40, 6), result.totals)
    }

    @Test
    fun cachedShellLaunchPolicySelectsSingleCanonicalHttpsOriginAndSkipsHttpOrRevoked() {
        assertTrue(AppCachePolicy.supportsCachedShell("https://dsh.example"))
        assertFalse(AppCachePolicy.supportsCachedShell("http://127.0.0.1:8765"))
        assertFalse(AppCachePolicy.supportsCachedShell("http://192.168.1.5:43128"))

        val pub = "https://pc.example.com"
        val relay = "https://relay.example.com"
        val lanHttp = "http://192.168.1.10:43128"
        val lanHttps = "https://lan.example.com"
        val dualHost = HostRecord(
            id = "h1",
            name = "Desktop",
            origin = pub,
            kind = HostRecord.KIND_GATEWAY,
            fingerprint = "fp1",
            routes = listOf(HostRoute(HostRouteType.PUBLIC, pub), HostRoute(HostRouteType.LAN, lanHttp)),
        )
        // Confirmed cached HTTPS canonical origin wins even when paired with LAN.
        assertEquals(pub, CachedShellLaunchPolicy.canonicalOrigin(dualHost, { false }, { it == pub }))
        // Uncached first launch keeps probe-then-load.
        assertNull(CachedShellLaunchPolicy.canonicalOrigin(dualHost, { false }, { false }))
        // Revoked origin cannot boot cached shell.
        assertNull(CachedShellLaunchPolicy.canonicalOrigin(dualHost, { it == pub }, { it == pub }))
        // LAN-first paired host promotes cached HTTPS public/relay origin as canonical.
        val lanFirst = dualHost.copy(origin = lanHttp, kind = HostRecord.KIND_LAN)
        assertEquals(pub, CachedShellLaunchPolicy.canonicalOrigin(lanFirst, { false }, { it == pub }))
        val relayFallback = dualHost.copy(
            origin = lanHttp,
            kind = HostRecord.KIND_LAN,
            routes = listOf(HostRoute(HostRouteType.LAN, lanHttp), HostRoute(HostRouteType.SELF_HOSTED, relay)),
        )
        assertEquals(relay, CachedShellLaunchPolicy.canonicalOrigin(relayFallback, { false }, { it == relay }))
        // LAN_ONLY mode never picks a disallowed PUBLIC HTTPS origin, but allows cached HTTPS LAN.
        assertNull(
            CachedShellLaunchPolicy.canonicalOrigin(
                dualHost.copy(mode = ConnectionMode.LAN_ONLY),
                { false },
                { it == pub },
            ),
        )
        val httpsLanOnly = dualHost.copy(
            mode = ConnectionMode.LAN_ONLY,
            routes = listOf(HostRoute(HostRouteType.PUBLIC, pub), HostRoute(HostRouteType.LAN, lanHttps)),
        )
        assertEquals(lanHttps, CachedShellLaunchPolicy.canonicalOrigin(httpsLanOnly, { false }, { it == lanHttps }))
        // Plain HTTP LAN-only host returns null.
        val httpLanOnly = HostRecord("h2", "LAN", lanHttp, HostRecord.KIND_LAN, "fp2")
        assertNull(CachedShellLaunchPolicy.canonicalOrigin(httpLanOnly, { false }, { true }))
    }
}
