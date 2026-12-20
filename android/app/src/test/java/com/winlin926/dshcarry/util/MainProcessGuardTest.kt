package com.winlin926.dshcarry.util

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MainProcessGuardTest {
    private val pkg = "com.winlin926.dshcarry"

    @Test
    fun onlyExactPackageProcessCountsAsMain() {
        assertTrue(MainProcessGuard.isMainProcess(pkg, pkg))
        for (child in listOf("$pkg:crashhelper", "$pkg:gpu", "$pkg:tab", "$pkg:gecko", "other.app")) {
            assertFalse(child, MainProcessGuard.isMainProcess(child, pkg))
        }
        assertFalse(MainProcessGuard.isMainProcess(null, pkg))
        assertFalse(MainProcessGuard.isMainProcess("", pkg))
        assertFalse(MainProcessGuard.isMainProcess("   ", pkg))
        assertFalse(MainProcessGuard.isMainProcess(pkg, null))
        assertFalse(MainProcessGuard.isMainProcess(pkg, ""))
    }

    @Test
    fun api28PlusUsesApplicationProcessNameOnly() {
        var legacyLookups = 0
        val main = MainProcessGuard.resolveProcessName(
            sdkInt = 28,
            currentPid = 100,
            api28ProcessName = { pkg },
            runningProcesses = { legacyLookups++; listOf(100 to "legacy-child") },
        )
        assertEquals(pkg, main)
        assertEquals(0, legacyLookups)

        val child = MainProcessGuard.resolveProcessName(
            sdkInt = 35,
            currentPid = 101,
            api28ProcessName = { "$pkg:gpu" },
            runningProcesses = { listOf(101 to pkg) },
        )
        assertEquals("$pkg:gpu", child)
        assertFalse(MainProcessGuard.isMainProcess(child, pkg))
    }

    @Test
    fun legacyApiMatchesRunningProcessByPidAndSkipsWhenUnknown() {
        val processes = listOf(10 to pkg, 11 to "$pkg:tab", 12 to null)
        assertEquals(
            pkg,
            MainProcessGuard.resolveProcessName(27, 10, { error("must not call API 28") }, { processes }),
        )
        assertEquals(
            "$pkg:tab",
            MainProcessGuard.resolveProcessName(26, 11, { null }, { processes }),
        )
        assertNull(MainProcessGuard.resolveProcessName(27, 999, { null }, { processes }))
        assertNull(MainProcessGuard.resolveProcessName(27, 10, { null }, { null }))
        assertNull(MainProcessGuard.resolveProcessName(27, 12, { null }, { processes }))
        assertNull(MainProcessGuard.resolveProcessName(28, 10, { null }, { processes }))
    }

    @Test
    fun resolverFailuresDegradeToUnknownInsteadOfCrashing() {
        assertNull(
            MainProcessGuard.resolveProcessName(28, 10, { throw SecurityException("denied") }, { null }),
        )
        assertNull(
            MainProcessGuard.resolveProcessName(27, 10, { null }, { throw RuntimeException("binder") }),
        )
        assertFalse(MainProcessGuard.isMainProcess(null, pkg))
    }

    @Test
    fun requireMainProcessAllowsMainAndRejectsChildrenOrUnknown() {
        MainProcessGuard.requireMainProcess(pkg, pkg)
        for (bad in listOf("$pkg:crashhelper", "$pkg:gpu", "$pkg:tab", null, "")) {
            val failure = runCatching { MainProcessGuard.requireMainProcess(bad, pkg) }.exceptionOrNull()
            assertTrue("expected failure for $bad", failure is IllegalStateException)
            assertTrue(failure!!.message!!.contains("main app process"))
        }
    }
}
