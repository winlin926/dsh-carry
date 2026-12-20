package com.winlin926.dshcarry.ui

import com.winlin926.dshcarry.engine.BootStage
import com.winlin926.dshcarry.engine.SessionBootState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SessionLoadingPolicyTest {
    private val origin = "https://dsh2.sanlin.xin"

    @Test
    fun workspaceHomeIsOnlySameOriginRoot() {
        assertTrue(SessionPagePolicy.isWorkspaceHome("https://dsh2.sanlin.xin/", origin))
        assertTrue(SessionPagePolicy.isWorkspaceHome("https://dsh2.sanlin.xin/?rc=lan", origin))
        assertTrue(SessionPagePolicy.isWorkspaceHome("https://dsh2.sanlin.xin/#/chat", origin))
        assertTrue(SessionPagePolicy.isWorkspaceHome("https://dsh2.sanlin.xin", origin))
        assertFalse(SessionPagePolicy.isWorkspaceHome("https://dsh2.sanlin.xin/pair#ticket=abc", origin))
        assertFalse(SessionPagePolicy.isWorkspaceHome("https://dsh2.sanlin.xin/hosts", origin))
        assertFalse(SessionPagePolicy.isWorkspaceHome("https://dsh2.sanlin.xin/chat/1", origin))
        assertFalse(SessionPagePolicy.isWorkspaceHome("https://github.com/", origin))
        assertFalse(SessionPagePolicy.isWorkspaceHome(null, origin))
        assertFalse(SessionPagePolicy.isWorkspaceHome("not a url", origin))
    }

    @Test
    fun pairingPagesAreRecognizedWithinTheExpectedOrigin() {
        assertTrue(SessionPagePolicy.isPairingPage("https://dsh2.sanlin.xin/pair#pair=token", origin))
        assertTrue(SessionPagePolicy.isPairingPage("https://dsh2.sanlin.xin/pair?x=1", origin))
        assertTrue(SessionPagePolicy.isPairingPage("https://dsh2.sanlin.xin/pair/", origin))
        assertFalse(SessionPagePolicy.isPairingPage("https://dsh2.sanlin.xin/", origin))
        assertFalse(SessionPagePolicy.isPairingPage("https://dsh2.sanlin.xin/hosts", origin))
        assertFalse(SessionPagePolicy.isPairingPage("https://evil.example/pair", origin))
        assertFalse(SessionPagePolicy.isPairingPage(null, origin))
    }

    @Test
    fun serverRenderedDenialAndUnavailableTitlesAreNotWorkspaceHome() {
        assertTrue(SessionPagePolicy.isNonWorkspaceTitle("设备尚未授权"))
        assertTrue(SessionPagePolicy.isNonWorkspaceTitle("Device not authorized"))
        assertTrue(SessionPagePolicy.isNonWorkspaceTitle("需要重新连接"))
        assertTrue(SessionPagePolicy.isNonWorkspaceTitle("Connect again"))
        assertTrue(SessionPagePolicy.isNonWorkspaceTitle("电脑暂时没有响应"))
        assertTrue(SessionPagePolicy.isNonWorkspaceTitle("  Your computer is not responding  "))
        assertFalse(SessionPagePolicy.isNonWorkspaceTitle("DeepSeek Harness"))
        assertFalse(SessionPagePolicy.isNonWorkspaceTitle("dsh2.sanlin.xin"))
        assertFalse(SessionPagePolicy.isNonWorkspaceTitle(""))
        assertFalse(SessionPagePolicy.isNonWorkspaceTitle(null))
    }

    @Test
    fun connectingStageIsIndeterminateEvenWithNumericProgress() {
        assertNull(SessionLoadingPolicy.determinateProgress(null))
        assertNull(SessionLoadingPolicy.determinateProgress(SessionBootState(BootStage.CONNECTING)))
        assertNull(SessionLoadingPolicy.determinateProgress(SessionBootState(BootStage.CONNECTING, 0.4f)))
    }

    @Test
    fun updatingAndOpeningStagesGrowSmoothlyToTheirTargets() {
        assertEquals(0.42f, SessionLoadingPolicy.determinateProgress(SessionBootState(BootStage.UPDATING, 0.42f))!!, 0f)
        assertEquals(0.95f, SessionLoadingPolicy.determinateProgress(SessionBootState(BootStage.OPENING, 0.95f))!!, 0f)
        assertEquals(
            SessionLoadingPolicy.DEFAULT_UPDATING_PROGRESS,
            SessionLoadingPolicy.determinateProgress(SessionBootState(BootStage.UPDATING, null))!!,
            0f,
        )
        assertEquals(
            SessionLoadingPolicy.DEFAULT_OPENING_PROGRESS,
            SessionLoadingPolicy.determinateProgress(SessionBootState(BootStage.OPENING, null))!!,
            0f,
        )
        assertEquals(1f, SessionLoadingPolicy.determinateProgress(SessionBootState(BootStage.READY))!!, 0f)
        assertEquals(0f, SessionLoadingPolicy.determinateProgress(SessionBootState(BootStage.FAILED))!!, 0f)
    }

    @Test
    fun loadingTimingMatchesSpecification() {
        assertEquals(200, SessionLoadingPolicy.READY_FADE_MS)
        assertEquals(12_000L, SessionLoadingPolicy.TIMEOUT_MS)
        assertEquals(45_000L, SessionLoadingPolicy.ACTIVE_BOOT_TIMEOUT_MS)
        assertEquals(2_000L, SessionBackPolicy.EXIT_HINT_WINDOW_MS)
    }

    @Test
    fun routeDotToneTracksBootStage() {
        assertEquals(SessionStatusTone.BRAND, SessionLoadingPolicy.statusTone(null))
        assertEquals(SessionStatusTone.BRAND, SessionLoadingPolicy.statusTone(BootStage.CONNECTING))
        for (stage in listOf(BootStage.UPDATING, BootStage.OPENING, BootStage.READY)) {
            assertEquals(stage.name, SessionStatusTone.SUCCESS, SessionLoadingPolicy.statusTone(stage))
        }
        assertEquals(SessionStatusTone.ERROR, SessionLoadingPolicy.statusTone(BootStage.FAILED))
    }

    @Test
    fun humanStatusCopyFollowsStageAndLocalizedWebLabel() {
        assertEquals("正在连接电脑…", SessionLoadingCopy.statusText(null, chinese = true))
        assertEquals("Connecting to computer…", SessionLoadingCopy.statusText(null, chinese = false))
        assertEquals("正在更新界面组件…", SessionLoadingCopy.statusText(SessionBootState(BootStage.UPDATING), true))
        assertEquals("正在打开对话…", SessionLoadingCopy.statusText(SessionBootState(BootStage.OPENING), true))
        assertEquals("Updating workspace…", SessionLoadingCopy.statusText(SessionBootState(BootStage.UPDATING), false))
        assertEquals("Opening chat…", SessionLoadingCopy.statusText(SessionBootState(BootStage.OPENING), false))
        assertEquals("正在更新界面组件…", SessionLoadingCopy.statusText(SessionBootState(BootStage.UPDATING, 0.4f, "  "), true))
        assertEquals("Updating workspace…", SessionLoadingCopy.statusText(SessionBootState(BootStage.UPDATING, 0.4f, "Updating workspace…"), false))
        assertEquals("启动失败", SessionLoadingCopy.statusText(SessionBootState(BootStage.FAILED, null, "启动失败"), true))
        assertTrue(SessionLoadingCopy.defaultStatus(BootStage.FAILED, true).isNotBlank())
        assertTrue(SessionLoadingCopy.defaultStatus(BootStage.FAILED, false).isNotBlank())
    }

    @Test
    fun localeAndExitHintCopy() {
        assertTrue(SessionLoadingCopy.isChinese("zh"))
        assertTrue(SessionLoadingCopy.isChinese("zh-CN"))
        assertTrue(SessionLoadingCopy.isChinese("ZH-Hans"))
        assertFalse(SessionLoadingCopy.isChinese("en"))
        assertFalse(SessionLoadingCopy.isChinese(null))
        assertEquals("再滑一次退到后台", SessionLoadingCopy.exitHint(true))
        assertEquals("Swipe again to run in background", SessionLoadingCopy.exitHint(false))
    }

    @Test
    fun backPriorityClosesPopupThenNavigatesThenLeavesPairingOrErrors() {
        assertEquals(
            SessionBackAction.DISMISS_POPUP,
            SessionBackPolicy.decide(true, true, true, true, false, null, 1_000L),
        )
        assertEquals(
            SessionBackAction.WEB_BACK,
            SessionBackPolicy.decide(false, true, true, true, false, 900L, 1_000L),
        )
        assertEquals(
            SessionBackAction.RETURN_TO_HOSTS,
            SessionBackPolicy.decide(false, false, true, false, false, null, 1_000L),
        )
        assertEquals(
            SessionBackAction.RETURN_TO_HOSTS,
            SessionBackPolicy.decide(false, false, false, true, false, null, 1_000L),
        )
        assertEquals(
            SessionBackAction.RETURN_TO_HOSTS,
            SessionBackPolicy.decide(false, false, false, false, true, null, 1_000L),
        )
    }

    @Test
    fun normalSessionNeedsSecondBackWithinTwoSecondsToBackground() {
        assertEquals(
            SessionBackAction.SHOW_EXIT_HINT,
            SessionBackPolicy.decide(false, false, false, false, false, null, 10_000L),
        )
        assertEquals(
            SessionBackAction.MOVE_TO_BACKGROUND,
            SessionBackPolicy.decide(false, false, false, false, false, 10_000L, 12_000L),
        )
        assertEquals(
            SessionBackAction.SHOW_EXIT_HINT,
            SessionBackPolicy.decide(false, false, false, false, false, 10_000L, 12_001L),
        )
        assertEquals(
            SessionBackAction.SHOW_EXIT_HINT,
            SessionBackPolicy.decide(false, false, false, false, false, 10_000L, 9_000L),
        )
    }
}
