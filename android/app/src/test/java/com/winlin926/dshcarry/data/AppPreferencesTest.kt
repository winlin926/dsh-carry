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
        assertEquals("< 0.1 MB", formatCacheSize(12_000L))
        assertEquals("1.5 MB", formatCacheSize((1.5 * 1024 * 1024).toLong()))
        assertEquals("24.6 MB", formatCacheSize((24.6 * 1024 * 1024).toLong()))
    }

    @Test
    fun swCacheClearPolicyTracksEpochsForSecureOrigins() {
        assertTrue(AppCachePolicy.supportsSwAssetCache("https://dsh.example"))
        assertTrue(AppCachePolicy.supportsSwAssetCache("HTTPS://DSH.EXAMPLE:8443"))
        assertTrue(AppCachePolicy.supportsSwAssetCache("http://127.0.0.1:8765"))
        assertTrue(AppCachePolicy.supportsSwAssetCache("http://localhost:8765"))
        assertFalse(AppCachePolicy.supportsSwAssetCache("http://192.168.1.5:8765"))
        assertFalse(AppCachePolicy.supportsSwAssetCache(null))

        assertFalse(AppCachePolicy.needsSwCacheClear("https://dsh.example", globalEpoch = 0L, originClearedEpoch = 0L))
        assertTrue(AppCachePolicy.needsSwCacheClear("https://dsh.example", globalEpoch = 1L, originClearedEpoch = 0L))
        assertTrue(AppCachePolicy.needsSwCacheClear("http://127.0.0.1:8765", globalEpoch = 1L, originClearedEpoch = 0L))
        assertFalse(AppCachePolicy.needsSwCacheClear("https://dsh.example", globalEpoch = 1L, originClearedEpoch = 1L))
        assertTrue(AppCachePolicy.needsSwCacheClear("https://dsh.example", globalEpoch = 2L, originClearedEpoch = 1L))
        assertFalse(AppCachePolicy.needsSwCacheClear("http://192.168.1.5:8765", globalEpoch = 2L, originClearedEpoch = 0L))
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
