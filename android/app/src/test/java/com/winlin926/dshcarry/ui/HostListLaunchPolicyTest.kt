package com.winlin926.dshcarry.ui

import android.content.Intent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HostListLaunchPolicyTest {
    private fun duplicate(
        isTaskRoot: Boolean = false,
        action: String? = Intent.ACTION_MAIN,
        launcher: Boolean = true,
        skipAutoConnect: Boolean = false,
    ) = HostListLaunchPolicy.shouldFinishDuplicateLauncher(isTaskRoot, action, launcher, skipAutoConnect)

    @Test
    fun nonRootLauncherTapFinishesDuplicateHostList() {
        assertTrue(duplicate())
    }

    @Test
    fun taskRootLauncherTapMustKeepTheRealEntryActivity() {
        assertFalse(duplicate(isTaskRoot = true))
    }

    @Test
    fun explicitSkipAutoConnectOrNonLauncherIntentIsNeverSwallowed() {
        assertFalse(duplicate(skipAutoConnect = true))
        assertFalse(duplicate(action = Intent.ACTION_VIEW))
        assertFalse(duplicate(action = null))
        assertFalse(duplicate(launcher = false))
    }

    @Test
    fun pickerAlwaysReturnsToTheOpenSessionOnFirstBack() {
        assertEquals(HostListBack.RETURN_TO_SESSION, HostListBack.decide(true, null, 10_000L))
        assertEquals(HostListBack.RETURN_TO_SESSION, HostListBack.decide(true, 10_000L, 10_500L))
    }

    @Test
    fun hostListNeedsSecondBackWithinTwoSecondsToMoveToBackground() {
        assertEquals(HostListBack.SHOW_HINT, HostListBack.decide(false, null, 10_000L))
        assertEquals(HostListBack.BACKGROUND, HostListBack.decide(false, 10_000L, 10_500L))
        assertEquals(HostListBack.BACKGROUND, HostListBack.decide(false, 10_000L, 12_000L))
        assertEquals(HostListBack.SHOW_HINT, HostListBack.decide(false, 10_000L, 12_001L))
        assertEquals(HostListBack.SHOW_HINT, HostListBack.decide(false, 10_000L, 9_000L))
    }

    @Test
    fun prewarmsEngineOnlyWhenHostsExistAndRuntimeIsColdAndForeground() {
        assertTrue(
            HostListLaunchPolicy.shouldPrewarmEngine(
                hasSavedHosts = true,
                runtimeInitialized = false,
                prewarmAlreadyScheduled = false,
                isFinishingOrDestroyed = false,
            ),
        )
        assertFalse(
            HostListLaunchPolicy.shouldPrewarmEngine(
                hasSavedHosts = false,
                runtimeInitialized = false,
                prewarmAlreadyScheduled = false,
                isFinishingOrDestroyed = false,
            ),
        )
        assertFalse(
            HostListLaunchPolicy.shouldPrewarmEngine(
                hasSavedHosts = true,
                runtimeInitialized = true,
                prewarmAlreadyScheduled = false,
                isFinishingOrDestroyed = false,
            ),
        )
        assertFalse(
            HostListLaunchPolicy.shouldPrewarmEngine(
                hasSavedHosts = true,
                runtimeInitialized = false,
                prewarmAlreadyScheduled = true,
                isFinishingOrDestroyed = false,
            ),
        )
        assertFalse(
            HostListLaunchPolicy.shouldPrewarmEngine(
                hasSavedHosts = true,
                runtimeInitialized = false,
                prewarmAlreadyScheduled = false,
                isFinishingOrDestroyed = true,
            ),
        )
    }
}
