package com.winlin926.dshcarry.ui

import com.winlin926.dshcarry.engine.BootStage
import com.winlin926.dshcarry.engine.SessionBootState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SessionLoadingPolicyTest {
    @Test
    fun failurePagesDoNotImplyRevocation() {
        assertTrue(SessionBackPolicy.returnFromFailure(false, true, false))
        assertTrue(SessionBackPolicy.returnFromFailure(false, false, true))
        assertFalse(SessionBackPolicy.returnFromFailure(true, true, false))
        assertFalse(SessionBackPolicy.returnFromFailure(false, false, false))
        assertTrue(SessionPagePolicy.isFailurePage("502 Bad Gateway"))
        assertTrue(SessionPagePolicy.isFailurePage("设备尚未授权"))
        assertFalse(SessionPagePolicy.isRevokedTitle("403 Forbidden"))
        assertFalse(SessionPagePolicy.isRevokedTitle("Device not authorized"))
        assertTrue(SessionPagePolicy.isRevokedTitle("Device access revoked"))
        assertFalse(SessionPagePolicy.isFailurePage("我的电脑 · dsh-carry"))
    }

    private val origin = "https://dsh2.sanlin.xin"

    @Test
    fun workspaceRoutesKeepNativeMaskExceptExplicitServicePages() {
        assertTrue(SessionPagePolicy.isWorkspaceHome("https://dsh2.sanlin.xin/", origin))
        assertTrue(SessionPagePolicy.isWorkspaceHome("https://dsh2.sanlin.xin/?rc=lan", origin))
        assertTrue(SessionPagePolicy.isWorkspaceHome("https://dsh2.sanlin.xin/#/chat", origin))
        assertTrue(SessionPagePolicy.isWorkspaceHome("https://dsh2.sanlin.xin", origin))
        assertTrue(SessionPagePolicy.isWorkspaceHome("https://dsh2.sanlin.xin/chat/1", origin))
        assertTrue(SessionPagePolicy.isWorkspaceHome("https://dsh2.sanlin.xin/session/abc?x=1", origin))
        assertTrue(SessionPagePolicy.isWorkspaceHome("https://dsh2.sanlin.xin/index.html", origin))
        assertFalse(SessionPagePolicy.isWorkspaceHome("https://dsh2.sanlin.xin/pair#ticket=abc", origin))
        assertFalse(SessionPagePolicy.isWorkspaceHome("https://dsh2.sanlin.xin/hosts", origin))
        assertFalse(SessionPagePolicy.isWorkspaceHome("https://dsh2.sanlin.xin/pair/", origin))
        assertFalse(SessionPagePolicy.isWorkspaceHome("https://dsh2.sanlin.xin/hosts/abc", origin))
        assertFalse(SessionPagePolicy.isWorkspaceHome("https://dsh2.sanlin.xin/rc/workspace-preview/abc/", origin))
        assertFalse(SessionPagePolicy.isWorkspaceHome("https://dsh2.sanlin.xin/rc/workspace-file/abc", origin))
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
        assertTrue(SessionPagePolicy.isNonWorkspaceTitle("连接 DeepSeek Harness"))
        assertTrue(SessionPagePolicy.isNonWorkspaceTitle("Connect to DeepSeek Harness"))
        assertTrue(SessionPagePolicy.isNonWorkspaceTitle("DSH Remote 配对"))
        assertTrue(SessionPagePolicy.isNonWorkspaceTitle("Pair with DSH Remote"))
        assertTrue(SessionPagePolicy.isNonWorkspaceTitle("DSH Remote"))
        assertTrue(SessionPagePolicy.isNonWorkspaceTitle("我的电脑 · dsh-carry"))
        assertTrue(SessionPagePolicy.isNonWorkspaceTitle("My Computers · dsh-carry"))
        assertTrue(SessionPagePolicy.isNonWorkspaceTitle("502 Bad Gateway"))
        assertTrue(SessionPagePolicy.isNonWorkspaceTitle("504 Gateway Time-out"))
        assertTrue(SessionPagePolicy.isNonWorkspaceTitle("503 Service Unavailable"))
        assertTrue(SessionPagePolicy.isNonWorkspaceTitle("403 Forbidden"))
        assertTrue(SessionPagePolicy.isNonWorkspaceTitle("Error 522"))
        assertTrue(SessionPagePolicy.isNonWorkspaceTitle("Bad Gateway"))
        assertFalse(SessionPagePolicy.isNonWorkspaceTitle("DeepSeek Harness"))
        assertFalse(SessionPagePolicy.isNonWorkspaceTitle("502.example.com"))
        assertFalse(SessionPagePolicy.isNonWorkspaceTitle("5020"))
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
        assertEquals(12_000L, SessionLoadingPolicy.TIMEOUT_MS)
        assertEquals(45_000L, SessionLoadingPolicy.ACTIVE_BOOT_TIMEOUT_MS)
        assertEquals(2_000L, SessionBackPolicy.EXIT_HINT_WINDOW_MS)
    }

    @Test
    fun launchExperienceIsFastByDefaultAndNeverMovesProgressBackwards() {
        assertTrue(SessionLaunchPolicy.FLIGHT_MS <= 200L)
        assertEquals(1_500L, SessionLaunchPolicy.FIRST_RUN_SPIN_MS)
        assertEquals(1_150L, SessionLaunchPolicy.FIRST_RUN_REVEAL_MS)
        assertEquals(360L, SessionLaunchPolicy.PROGRESS_REVEAL_MS)
        assertEquals(6_000L, SessionLaunchPolicy.stallTimeoutMs(BootStage.CONNECTING))
        assertEquals(25_000L, SessionLaunchPolicy.stallTimeoutMs(BootStage.UPDATING))
        assertEquals(3_500L, SessionLaunchPolicy.SLOW_HINT_MS)
        assertEquals(0.10f, SessionLaunchPolicy.progressTarget(null, 0f), 0.0001f)
        val downloading = SessionLaunchPolicy.progressTarget(SessionBootState(BootStage.DOWNLOADING), 0.10f)
        assertEquals(0.28f, downloading, 0.0001f)
        val updating = SessionLaunchPolicy.progressTarget(SessionBootState(BootStage.UPDATING, 0.5f), downloading)
        assertEquals(0.57f, updating, 0.0001f)
        // Late/reordered events can never pull the bar backwards.
        assertEquals(updating, SessionLaunchPolicy.progressTarget(SessionBootState(BootStage.CONNECTING), updating), 0.0001f)
        assertEquals(1f, SessionLaunchPolicy.progressTarget(SessionBootState(BootStage.READY), updating), 0.0001f)
        assertEquals(0.93f, SessionLaunchPolicy.progressTarget(SessionBootState(BootStage.OPENING, 0.5f), 0.86f), 0.0001f)
    }

    @Test
    fun launchCaptionKeepsPluginCountsSeparateFromLocalizedStatus() {
        assertEquals("正在连接电脑…", SessionLaunchPolicy.caption(null, chinese = true, stalled = false))
        assertEquals("正在下载界面…", SessionLaunchPolicy.caption(SessionBootState(BootStage.DOWNLOADING), true, false))
        val updating = SessionBootState(BootStage.UPDATING, 0.5f, done = 58, total = 116)
        assertEquals("正在初始化插件", SessionLaunchPolicy.caption(updating, chinese = true, stalled = false))
        assertEquals("Initializing plugins", SessionLaunchPolicy.caption(updating, chinese = false, stalled = false))
        assertEquals("58 / 116", SessionLaunchPolicy.countsText(updating))
        assertNull(SessionLaunchPolicy.countsText(updating.copy(total = null)))
        assertNull(SessionLaunchPolicy.countsText(updating.copy(stage = BootStage.READY)))
        assertEquals("正在打开工作区…", SessionLaunchPolicy.caption(SessionBootState(BootStage.OPENING), true, false))
        assertEquals("工作区已就绪", SessionLaunchPolicy.caption(SessionBootState(BootStage.READY), true, false))
        assertEquals("初始化耗时较长", SessionLaunchPolicy.caption(updating, true, true))
        assertEquals("Initialization is taking longer", SessionLaunchPolicy.caption(updating, false, true))
        assertEquals("启动失败，请重试", SessionLaunchPolicy.caption(SessionBootState(BootStage.FAILED), true, true))
    }

    @Test
    fun launchTaglineUsesTheSameLanguageAsProgress() {
        assertEquals("桌面任务，随身带走", SessionLaunchPolicy.tagline(SessionLoadingCopy.isChinese("zh-Hant")))
        for (locale in listOf("en", "fr", null)) {
            assertEquals("Take your desktop anywhere", SessionLaunchPolicy.tagline(SessionLoadingCopy.isChinese(locale)))
        }
    }

    @Test
    fun wakeRespondsToMotionAcrossClockWrapThenSettlesAtRest() {
        val wake = WakeMotion()
        wake.advance(0.95f, 0.28f)
        assertEquals(0f, wake.energy, 0f)
        wake.advance(0.99f, 0.34f)
        val energy = wake.energy
        assertTrue(energy in 0.5f..1f)
        val drop = wake.drops.first()
        assertEquals(0.34f, drop.origin, 0f)
        wake.advance(0.01f, 0.36f)
        assertTrue(wake.energy > energy)
        assertTrue(drop.age > 0f)
        assertEquals(0.34f, drop.origin, 0f)
        repeat(24) { wake.advance(0.03f + it * 0.02f, 0.36f) }
        assertTrue(wake.energy < 0.001f)
        assertTrue(wake.drops.all { it.age >= 1f })
        wake.advance(0.85f, 0.87f)
        assertEquals(0f, wake.energy, 0f)
        assertTrue(wake.drops.all { it.age >= 1f })
    }

    @Test
    fun routeDotToneTracksBootStage() {
        assertEquals(SessionStatusTone.BRAND, SessionLoadingPolicy.statusTone(null))
        assertEquals(SessionStatusTone.BRAND, SessionLoadingPolicy.statusTone(BootStage.CONNECTING))
        assertEquals(SessionStatusTone.BRAND, SessionLoadingPolicy.statusTone(BootStage.DOWNLOADING))
        for (stage in listOf(BootStage.UPDATING, BootStage.OPENING, BootStage.READY)) {
            assertEquals(stage.name, SessionStatusTone.SUCCESS, SessionLoadingPolicy.statusTone(stage))
        }
        assertEquals(SessionStatusTone.ERROR, SessionLoadingPolicy.statusTone(BootStage.FAILED))
    }

    @Test
    fun humanStatusCopyFollowsStageAndLocalizedWebLabel() {
        assertEquals("正在连接电脑…", SessionLoadingCopy.statusText(null, chinese = true))
        assertEquals("Connecting to computer…", SessionLoadingCopy.statusText(null, chinese = false))
        assertEquals("正在下载界面…", SessionLoadingCopy.statusText(SessionBootState(BootStage.DOWNLOADING), true))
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
        assertEquals("再滑一次返回主机列表", SessionLoadingCopy.returnToHostsHint(true))
        assertEquals("Swipe again to return to hosts", SessionLoadingCopy.returnToHostsHint(false))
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
    fun normalSessionNeedsSecondBackWithinTwoSecondsToReturnToHosts() {
        assertEquals(
            SessionBackAction.SHOW_EXIT_HINT,
            SessionBackPolicy.decide(false, false, false, false, false, null, 10_000L, confirmedHome = true),
        )
        assertEquals(
            SessionBackAction.RETURN_TO_HOSTS,
            SessionBackPolicy.decide(false, false, false, false, false, 10_000L, 12_000L, confirmedHome = true),
        )
        assertEquals(
            SessionBackAction.SHOW_EXIT_HINT,
            SessionBackPolicy.decide(false, false, false, false, false, 10_000L, 12_001L, confirmedHome = true),
        )
        assertEquals(
            SessionBackAction.SHOW_EXIT_HINT,
            SessionBackPolicy.decide(false, false, false, false, false, 10_000L, 9_000L, confirmedHome = true),
        )
    }

    @Test
    fun spinRevealPlaysOnFirstInstallUpgradeNewHostAndDailyFirstColdLaunch() {
        // First install (no stored version)
        assertTrue(SessionLaunchPolicy.shouldPlaySpinReveal(null, "2026-12-21", -1, 10, isColdLaunch = true, isNewHostLaunch = false))
        // Same day, same version, subsequent launch -> breathing
        assertFalse(SessionLaunchPolicy.shouldPlaySpinReveal("2026-12-21", "2026-12-21", 10, 10, isColdLaunch = true, isNewHostLaunch = false))
        // Next day cold launch -> spin
        assertTrue(SessionLaunchPolicy.shouldPlaySpinReveal("2026-12-21", "2026-12-22", 10, 10, isColdLaunch = true, isNewHostLaunch = false))
        // Next day warm switch (app stayed alive in background) -> breathing
        assertFalse(SessionLaunchPolicy.shouldPlaySpinReveal("2026-12-21", "2026-12-22", 10, 10, isColdLaunch = false, isNewHostLaunch = false))
        // App version upgrade -> spin even on same day
        assertTrue(SessionLaunchPolicy.shouldPlaySpinReveal("2026-12-21", "2026-12-21", 10, 11, isColdLaunch = false, isNewHostLaunch = false))
        // Pairing a new computer -> spin even on same day
        assertTrue(SessionLaunchPolicy.shouldPlaySpinReveal("2026-12-21", "2026-12-21", 10, 10, isColdLaunch = false, isNewHostLaunch = true))
    }

    @Test
    fun appendClearCacheQueryTargetsWorkspaceRoutesWithoutDuplicating() {
        assertEquals(
            "https://dsh2.sanlin.xin/?rc_clear_cache=1",
            SessionPagePolicy.appendClearCacheQuery("https://dsh2.sanlin.xin/", origin),
        )
        assertEquals(
            "https://dsh2.sanlin.xin/?rc=lan&rc_clear_cache=1",
            SessionPagePolicy.appendClearCacheQuery("https://dsh2.sanlin.xin/?rc=lan", origin),
        )
        assertEquals(
            "https://dsh2.sanlin.xin/?rc_clear_cache=1#/chat",
            SessionPagePolicy.appendClearCacheQuery("https://dsh2.sanlin.xin/#/chat", origin),
        )
        assertEquals(
            "https://dsh2.sanlin.xin/?rc_clear_cache=1",
            SessionPagePolicy.appendClearCacheQuery("https://dsh2.sanlin.xin/?rc_clear_cache=1", origin),
        )
        assertEquals(
            "https://dsh2.sanlin.xin/pair#ticket=abc",
            SessionPagePolicy.appendClearCacheQuery("https://dsh2.sanlin.xin/pair#ticket=abc", origin),
        )
        assertEquals(
            "https://other.example/",
            SessionPagePolicy.appendClearCacheQuery("https://other.example/", origin),
        )
    }

    @Test
    fun routeSwitchPolicyDistinguishesLosslessFromRiskyReloads() {
        val lossless = RouteSwitchPolicy.evaluate(
            PageStateSnapshot(
                recognized = true,
                path = "/chat/abc",
                sessionId = "abc",
                draftText = "hello",
                draftRestorable = true,
                attachmentCount = 0,
                attachmentsRestorable = true,
                uploading = false,
                scrollTop = 420,
                scrollHeight = 1200,
                atBottom = false,
            ),
        )
        assertTrue(lossless.canAutoSwitch)
        assertTrue(lossless.risks.isEmpty())

        val uploading = RouteSwitchPolicy.evaluate(
            PageStateSnapshot(recognized = true, uploading = true, attachmentCount = 1, attachmentsRestorable = false),
        )
        assertFalse(uploading.canAutoSwitch)
        assertEquals(listOf(SwitchLossRisk.UPLOAD_IN_PROGRESS, SwitchLossRisk.ATTACHMENTS), uploading.risks)
        assertTrue(RouteSwitchPolicy.riskSummary(uploading.risks, chinese = true).contains("上传"))
        assertTrue(RouteSwitchPolicy.riskSummary(uploading.risks, chinese = false).contains("upload", ignoreCase = true))

        val unRestorableDraft = RouteSwitchPolicy.evaluate(
            PageStateSnapshot(recognized = true, draftText = "unsent", draftRestorable = false),
        )
        assertFalse(unRestorableDraft.canAutoSwitch)
        assertEquals(listOf(SwitchLossRisk.DRAFT), unRestorableDraft.risks)

        val uncertain = RouteSwitchPolicy.evaluate(null)
        assertFalse(uncertain.canAutoSwitch)
        assertEquals(listOf(SwitchLossRisk.UNCERTAIN_STATE), uncertain.risks)

        assertEquals("https://pc.example.com/chat/abc?x=1", RouteSwitchPolicy.targetUrl("https://pc.example.com", "/chat/abc?x=1"))
        assertEquals("https://pc.example.com/", RouteSwitchPolicy.targetUrl("https://pc.example.com", "/pair#secret"))
        assertEquals("https://pc.example.com/", RouteSwitchPolicy.targetUrl("https://pc.example.com", "//evil.example/x"))
    }

    @Test
    fun sessionIntentPolicyReusesActiveLanSwitchedSessionAndRejectsDeletedNotifications() {
        val pub = "https://pc.example.com"
        val lan = "http://192.168.1.10:43128"

        // Tapping notification for canonical public origin while active session is LAN-switched reuses session.
        assertEquals(
            NewIntentDecision.REUSE_ACTIVE,
            SessionIntentPolicy.decideNewIntent(
                incomingPairingUrl = null,
                incomingOrigin = pub,
                fromNotification = true,
                activeHostOrigin = pub,
                activeExpectedOrigin = lan,
                activeHostId = "host-1",
                activeHostRoutes = setOf(pub, lan),
                incomingHostId = "host-1",
            ),
        )

        // Old notification for a deleted host must never re-register or recreate.
        assertEquals(
            NewIntentDecision.IGNORE_DELETED_NOTIFICATION,
            SessionIntentPolicy.decideNewIntent(
                incomingPairingUrl = null,
                incomingOrigin = "https://deleted.example.com",
                fromNotification = true,
                activeHostOrigin = pub,
                activeExpectedOrigin = lan,
                activeHostId = "host-1",
                activeHostRoutes = setOf(pub, lan),
                incomingHostId = null,
            ),
        )

        // Switching to a genuinely different host recreates.
        assertEquals(
            NewIntentDecision.RECREATE,
            SessionIntentPolicy.decideNewIntent(
                incomingPairingUrl = null,
                incomingOrigin = "https://other.example.com",
                fromNotification = false,
                activeHostOrigin = pub,
                activeExpectedOrigin = lan,
                activeHostId = "host-1",
                activeHostRoutes = setOf(pub, lan),
                incomingHostId = "host-2",
            ),
        )

        // Explicit pairing URL always recreates.
        assertEquals(
            NewIntentDecision.RECREATE,
            SessionIntentPolicy.decideNewIntent(
                incomingPairingUrl = "https://pc.example.com/pair#pair=abc",
                incomingOrigin = null,
                fromNotification = false,
                activeHostOrigin = pub,
                activeExpectedOrigin = lan,
                activeHostId = "host-1",
                activeHostRoutes = setOf(pub, lan),
                incomingHostId = "host-1",
            ),
        )
    }
}
