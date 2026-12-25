package com.winlin926.dshcarry.data

import com.winlin926.dshcarry.ui.formatCacheSize
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
}
