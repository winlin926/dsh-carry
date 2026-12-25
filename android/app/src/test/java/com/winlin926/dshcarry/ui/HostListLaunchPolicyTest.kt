package com.winlin926.dshcarry.ui

import android.content.Intent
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
    fun hostListNeedsSecondBackWithinTwoSecondsToMoveToBackground() {
        assertFalse(HostListBackPolicy.shouldMoveToBackground(null, 10_000L))
        assertTrue(HostListBackPolicy.shouldMoveToBackground(10_000L, 10_500L))
        assertTrue(HostListBackPolicy.shouldMoveToBackground(10_000L, 12_000L))
        assertFalse(HostListBackPolicy.shouldMoveToBackground(10_000L, 12_001L))
        assertFalse(HostListBackPolicy.shouldMoveToBackground(10_000L, 9_000L))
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
