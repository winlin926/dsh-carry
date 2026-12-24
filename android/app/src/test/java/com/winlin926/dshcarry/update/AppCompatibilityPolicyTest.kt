package com.winlin926.dshcarry.update

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AppCompatibilityPolicyTest {

    @Test
    fun `compareSemver orders major minor patch and prerelease`() {
        assertEquals(0, AppCompatibilityPolicy.compareSemver("1.3.0", "1.3.0"))
        assertEquals(0, AppCompatibilityPolicy.compareSemver("v1.3.0", "1.3.0"))
        assertTrue(AppCompatibilityPolicy.compareSemver("1.2.9", "1.3.0")!! < 0)
        assertTrue(AppCompatibilityPolicy.compareSemver("1.3.0", "1.4.0")!! < 0)
        assertTrue(AppCompatibilityPolicy.compareSemver("1.3.0-rc.1", "1.3.0")!! < 0)
        assertTrue(AppCompatibilityPolicy.compareSemver("1.3.0-rc.2", "1.3.0-rc.10")!! < 0)
        assertTrue(AppCompatibilityPolicy.compareSemver("2.0.0", "1.9.9")!! > 0)
        assertNull(AppCompatibilityPolicy.compareSemver("not-a-version", "1.3.0"))
    }

    @Test
    fun `evaluate classifies compatible recommended and required tiers`() {
        val same = AppCompatibilityPolicy.evaluate("1.3.0", "1.3.0", "1.3.0")
        assertEquals(AppCompatibilityPolicy.CompatibilityLevel.COMPATIBLE, same.level)

        val newer = AppCompatibilityPolicy.evaluate("1.5.0", "1.3.0", "1.4.0")
        assertEquals(AppCompatibilityPolicy.CompatibilityLevel.COMPATIBLE, newer.level)

        val recommended = AppCompatibilityPolicy.evaluate("1.3.0", "1.3.0", "1.4.0")
        assertEquals(AppCompatibilityPolicy.CompatibilityLevel.UPDATE_RECOMMENDED, recommended.level)
        assertEquals("1.4.0", recommended.recommendedAppVersion)

        val required = AppCompatibilityPolicy.evaluate("1.3.0", "1.4.0", "1.5.0")
        assertEquals(AppCompatibilityPolicy.CompatibilityLevel.UPDATE_REQUIRED, required.level)
        assertEquals("1.4.0", required.minAppVersion)
    }

    @Test
    fun `evaluate degrades safely to compatible on missing or invalid fields`() {
        assertEquals(
            AppCompatibilityPolicy.CompatibilityLevel.COMPATIBLE,
            AppCompatibilityPolicy.evaluate("1.3.0", null, null).level,
        )
        assertEquals(
            AppCompatibilityPolicy.CompatibilityLevel.COMPATIBLE,
            AppCompatibilityPolicy.evaluate("1.3.0", "bad", "also-bad").level,
        )
        assertEquals(
            AppCompatibilityPolicy.CompatibilityLevel.COMPATIBLE,
            AppCompatibilityPolicy.evaluate("", "1.4.0", "1.4.0").level,
        )
    }
}
