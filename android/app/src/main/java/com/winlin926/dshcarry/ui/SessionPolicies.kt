package com.winlin926.dshcarry.ui

import com.winlin926.dshcarry.engine.BootStage
import com.winlin926.dshcarry.engine.SessionBootState
import com.winlin926.dshcarry.net.HostUrlPolicy
import java.net.URI
import java.util.Locale

/** Pure URL classification for workspace home vs pairing pages. */
internal object SessionPagePolicy {
    const val CACHE_CLEAR_QUERY_KEY = "rc_clear_cache"

    private fun pathOf(url: String?): String? {
        if (url.isNullOrBlank()) return null
        return runCatching { URI(url).rawPath }.getOrNull()
    }

    /** Appends the one-shot cache-clear query marker to a workspace URL without duplicating it. */
    fun appendClearCacheQuery(url: String, expectedOrigin: String): String {
        if (!isWorkspaceHome(url, expectedOrigin)) return url
        val hashIndex = url.indexOf('#')
        val withoutHash = if (hashIndex >= 0) url.substring(0, hashIndex) else url
        val fragment = if (hashIndex >= 0) url.substring(hashIndex) else ""
        val queryIndex = withoutHash.indexOf('?')
        if (queryIndex < 0) {
            return "$withoutHash?$CACHE_CLEAR_QUERY_KEY=1$fragment"
        }
        val query = withoutHash.substring(queryIndex + 1)
        val alreadyPresent = query.split('&').any { part ->
            part == CACHE_CLEAR_QUERY_KEY || part.startsWith("$CACHE_CLEAR_QUERY_KEY=")
        }
        if (alreadyPresent) return url
        val sep = if (query.isEmpty()) "" else "&"
        return "$withoutHash$sep$CACHE_CLEAR_QUERY_KEY=1$fragment"
    }

    fun isWorkspaceHome(url: String?, expectedOrigin: String): Boolean {
        if (url == null || expectedOrigin.isEmpty() || !HostUrlPolicy.sameOrigin(url, expectedOrigin)) return false
        val rawPath = pathOf(url) ?: return false
        val path = rawPath.lowercase(Locale.ROOT).trimEnd('/').ifEmpty { "/" }
        // Any same-origin route is a workspace route unless it is an explicit service/error page.
        // Keep the native mask through deep routes until boot.js reports READY.
        val excluded = listOf("/pair", "/hosts", "/rc/workspace-preview", "/rc/workspace-file")
        if (excluded.any { path == it || path.startsWith("$it/") }) return false
        return true
    }

    fun isPairingPage(url: String?, expectedOrigin: String): Boolean {
        if (url == null || expectedOrigin.isEmpty() || !HostUrlPolicy.sameOrigin(url, expectedOrigin)) return false
        val path = pathOf(url) ?: return false
        return path == "/pair" || path.startsWith("/pair/")
    }

    /** Server-rendered denial/pairing/unavailable and proxy error pages reuse `/`, so recognize their titles. */
    fun isNonWorkspaceTitle(title: String?): Boolean {
        val normalized = title?.trim()?.lowercase(Locale.ROOT) ?: return false
        if (normalized.isEmpty()) return false
        if (normalized in NON_WORKSPACE_TITLES) return true
        if (normalized in HTTP_ERROR_TITLES) return true
        return HTTP_ERROR_STATUS_TITLE.matches(normalized)
    }

    fun isRevokedTitle(title: String?): Boolean = title == "Device access revoked" || title == "设备授权已撤销"

    fun isFailurePage(title: String?): Boolean = isNonWorkspaceTitle(title) && title?.trim()?.lowercase(Locale.ROOT) !in
        setOf("连接 deepseek harness", "connect to deepseek harness", "dsh remote 配对", "pair with dsh remote",
            "dsh remote", "我的电脑 · dsh-carry", "my computers · dsh-carry")

    private val NON_WORKSPACE_TITLES = setOf(
        "设备尚未授权",
        "设备授权已撤销",
        "device access revoked",
        "device not authorized",
        "需要重新连接",
        "connect again",
        "电脑暂时没有响应",
        "your computer is not responding",
        "连接 deepseek harness",
        "connect to deepseek harness",
        "dsh remote 配对",
        "pair with dsh remote",
        "dsh remote",
        "我的电脑 · dsh-carry",
        "my computers · dsh-carry",
    )

    private val HTTP_ERROR_TITLES = setOf(
        "bad request",
        "unauthorized",
        "forbidden",
        "not found",
        "request timeout",
        "request-uri too large",
        "uri too long",
        "too many requests",
        "internal server error",
        "bad gateway",
        "service unavailable",
        "service temporarily unavailable",
        "gateway timeout",
        "gateway time-out",
    )

    // Matches standard reverse-proxy / CDN HTTP error page titles (e.g. "502 Bad Gateway", "Error 504").
    private val HTTP_ERROR_STATUS_TITLE = Regex(
        "^(?:(?:http\\s+)?error\\s+)?(?:400|401|403|404|408|413|414|429|500|502|503|504|52[0-6])(?:\\b|[\\s:\\-|].*)$",
    )
}

internal enum class SessionBackAction { DISMISS_POPUP, WEB_BACK, RETURN_TO_HOSTS, SHOW_EXIT_HINT, STAY }

/** A missing handler or empty browser history never proves that the chat is in front. */
internal object SessionBackPolicy {
    const val EXIT_HINT_WINDOW_MS = 2_000L

    fun returnFromFailure(hasPopup: Boolean, failureDocument: Boolean, loadingHome: Boolean) =
        !hasPopup && (failureDocument || loadingHome)

    fun isWithinExitWindow(lastHintAtMs: Long?, nowMs: Long): Boolean =
        lastHintAtMs != null && nowMs >= lastHintAtMs && nowMs - lastHintAtMs <= EXIT_HINT_WINDOW_MS

    fun decide(
        hasPopup: Boolean,
        canGoBack: Boolean,
        hasErrorOverlay: Boolean,
        isPairingPage: Boolean,
        invalidLaunch: Boolean,
        lastHintAtMs: Long?,
        nowMs: Long,
        confirmedHome: Boolean = false,
    ): SessionBackAction {
        if (hasPopup) return SessionBackAction.DISMISS_POPUP
        if (invalidLaunch || hasErrorOverlay || isPairingPage) {
            return if (canGoBack) SessionBackAction.WEB_BACK else SessionBackAction.RETURN_TO_HOSTS
        }
        if (!confirmedHome) return SessionBackAction.STAY
        if (isWithinExitWindow(lastHintAtMs, nowMs)) {
            return SessionBackAction.RETURN_TO_HOSTS
        }
        return SessionBackAction.SHOW_EXIT_HINT
    }
}

internal enum class SessionStatusTone { BRAND, SUCCESS, ERROR }

internal object SessionLoadingPolicy {
    const val TIMEOUT_MS = 12_000L
    const val ACTIVE_BOOT_TIMEOUT_MS = 45_000L
    const val DEFAULT_UPDATING_PROGRESS = 0.35f
    const val DEFAULT_OPENING_PROGRESS = 0.85f

    /** Null means the flowing indeterminate capsule; otherwise the determinate target 0..1. */
    fun determinateProgress(state: SessionBootState?): Float? = when (state?.stage) {
        null, BootStage.CONNECTING, BootStage.DOWNLOADING -> null
        BootStage.UPDATING -> (state.progress ?: DEFAULT_UPDATING_PROGRESS).coerceIn(0f, 1f)
        BootStage.OPENING -> (state.progress ?: DEFAULT_OPENING_PROGRESS).coerceIn(0f, 1f)
        BootStage.READY -> 1f
        BootStage.FAILED -> 0f
    }

    /** Route capsule status dot: connecting=brand blue, active/completed=green, failed=error. */
    fun statusTone(stage: BootStage?): SessionStatusTone = when (stage) {
        null, BootStage.CONNECTING, BootStage.DOWNLOADING -> SessionStatusTone.BRAND
        BootStage.UPDATING, BootStage.OPENING, BootStage.READY -> SessionStatusTone.SUCCESS
        BootStage.FAILED -> SessionStatusTone.ERROR
    }
}

/** Inline bilingual copy for the native loading screen (no shared string resources touched). */
internal object SessionLoadingCopy {
    fun isChinese(language: String?): Boolean = language?.startsWith("zh", ignoreCase = true) == true

    fun defaultStatus(stage: BootStage?, chinese: Boolean): String = when (stage) {
        null, BootStage.CONNECTING -> if (chinese) "正在连接电脑…" else "Connecting to computer…"
        BootStage.DOWNLOADING -> if (chinese) "正在下载界面…" else "Downloading interface…"
        BootStage.UPDATING -> if (chinese) "正在更新界面组件…" else "Updating workspace…"
        BootStage.OPENING -> if (chinese) "正在打开对话…" else "Opening chat…"
        BootStage.READY -> if (chinese) "已就绪" else "Ready"
        BootStage.FAILED -> if (chinese) "启动失败，请返回重试" else "Startup failed. Please go back and try again."
    }

    fun statusText(state: SessionBootState?, chinese: Boolean): String {
        val label = state?.label?.trim()?.takeIf { it.isNotEmpty() }
        return label ?: defaultStatus(state?.stage, chinese)
    }

    fun exitHint(chinese: Boolean): String =
        if (chinese) "再滑一次退到后台" else "Swipe again to run in background"

    fun returnToHostsHint(chinese: Boolean): String =
        if (chinese) "再滑一次返回主机列表" else "Swipe again to return to hosts"

    /** Non-blocking copy for a route switch whose page-state restore was not confirmed. */
    fun routeRestoreNotice(notice: RouteSwitchConfirmation.Notice, chinese: Boolean): String = when {
        notice.rolledBack && notice.originalRestored == null ->
            if (chinese) "已切回原线路，正在恢复页面内容…" else "Returned to the previous route. Restoring the page…"
        notice.rolledBack && notice.originalRestored == true ->
            if (chinese) "已切回原线路，未发送的内容已恢复。" else "Returned to the previous route. Your unsent content was restored."
        notice.rolledBack ->
            if (chinese) "已切回原线路，但未发送的内容可能未恢复，请检查输入框。"
            else "Returned to the previous route, but your unsent content may not be restored. Check the composer."
        notice.originalRestored == null ->
            if (chinese) "切换后未能确认页面恢复，正在重试恢复内容…" else "Could not confirm the page restored after switching. Retrying the restore…"
        notice.originalRestored ->
            if (chinese) "切换后未能恢复页面，当前页面内容已恢复。" else "The switch could not restore the page. Your content was restored on this page."
        else ->
            if (chinese) "切换后未能恢复页面内容，请检查草稿是否仍在。" else "The page could not be restored after switching. Check that your draft is still here."
    }
}

/** Snapshot of active conversation UI state reported by the WebExtension bridge before a route reload. */
data class PageStateSnapshot(
    val recognized: Boolean = false,
    val path: String = "/",
    val sessionId: String? = null,
    val draftText: String = "",
    val draftRestorable: Boolean = false,
    val attachmentCount: Int = 0,
    val attachmentsRestorable: Boolean = false,
    val uploading: Boolean = false,
    val scrollTop: Int = 0,
    val scrollHeight: Int = 0,
    val atBottom: Boolean = true,
)

internal enum class SwitchLossRisk {
    UPLOAD_IN_PROGRESS,
    ATTACHMENTS,
    DRAFT,
    UNCERTAIN_STATE,
}

internal data class SwitchEvaluation(
    val canAutoSwitch: Boolean,
    val risks: List<SwitchLossRisk>,
)

/** Decides whether a cross-origin route reload can proceed automatically or requires a 1-click user action. */
internal object RouteSwitchPolicy {
    fun evaluate(snapshot: PageStateSnapshot?): SwitchEvaluation {
        if (snapshot == null || !snapshot.recognized) {
            return SwitchEvaluation(
                canAutoSwitch = false,
                risks = listOf(SwitchLossRisk.UNCERTAIN_STATE),
            )
        }
        val risks = ArrayList<SwitchLossRisk>()
        if (snapshot.uploading) risks.add(SwitchLossRisk.UPLOAD_IN_PROGRESS)
        if (snapshot.attachmentCount > 0 && !snapshot.attachmentsRestorable) {
            risks.add(SwitchLossRisk.ATTACHMENTS)
        }
        if (snapshot.draftText.isNotEmpty() && !snapshot.draftRestorable) {
            risks.add(SwitchLossRisk.DRAFT)
        }
        return SwitchEvaluation(canAutoSwitch = risks.isEmpty(), risks = risks)
    }

    fun riskSummary(risks: List<SwitchLossRisk>, chinese: Boolean): String {
        if (risks.isEmpty()) {
            return if (chinese) "将重新打开当前对话" else "Reloads the current conversation"
        }
        val parts = risks.map { risk ->
            when (risk) {
                SwitchLossRisk.UPLOAD_IN_PROGRESS ->
                    if (chinese) "当前有上传进行中，切换会中断上传" else "An upload is in progress and will be interrupted"
                SwitchLossRisk.ATTACHMENTS ->
                    if (chinese) "已选附件可能需要重新选择" else "Selected attachments may need to be re-selected"
                SwitchLossRisk.DRAFT ->
                    if (chinese) "未发送草稿可能无法自动保留" else "Unsent draft may not be restored"
                SwitchLossRisk.UNCERTAIN_STATE ->
                    if (chinese) "当前页面状态可能无法完整保留" else "Current page state may not carry over"
            }
        }
        return parts.joinToString(if (chinese) "；" else ". ")
    }

    /** Preserves the conversation relative path when moving between origins of the same host. */
    fun targetUrl(targetOrigin: String, path: String?): String {
        val origin = HostUrlPolicy.normalizeHostOrigin(targetOrigin) ?: return targetOrigin
        val raw = path?.trim().orEmpty()
        if (raw.isEmpty() || !raw.startsWith("/") || raw.startsWith("//")) return "$origin/"
        val candidate = "$origin$raw"
        return if (SessionPagePolicy.isWorkspaceHome(candidate, origin)) candidate else "$origin/"
    }
}

/** A page-state transfer that native is waiting to see restored on the target document. */
data class PendingPageStateRestore(val id: String, val snapshot: PageStateSnapshot)

/** Outcome of a page-state transfer reported by the WebExtension or the native engine. */
data class PageStateRestoreResult(
    val id: String,
    val ok: Boolean = false,
    val draftRestored: Boolean = false,
    val scrollRestored: Boolean = false,
    /** False when the document is not a workspace page (error/denied/pairing), so nothing was restored. */
    val workspace: Boolean = true,
    val timedOut: Boolean = false,
)

/**
 * Confirmation state machine for a cross-origin route reload that carries page state.
 *
 * The switch is only confirmed by a successful restore on the target workspace document. Any other
 * outcome keeps the snapshot: the original page is recovered through history when possible and the
 * snapshot is re-armed there, otherwise the snapshot stays armed for the next document on the
 * current origin. An error page therefore never consumes the pending restore.
 */
internal class RouteSwitchConfirmation {
    data class Pending(
        val id: String,
        val fromOrigin: String,
        val fromUrl: String,
        val toOrigin: String,
        val snapshot: PageStateSnapshot,
    )

    /** Non-blocking hint shown while the original page restores, or after the outcome is known. */
    data class Notice(
        val rolledBack: Boolean,
        val offerPublic: Boolean,
        /** Null while the original/current page is still restoring, otherwise whether it succeeded. */
        val originalRestored: Boolean? = null,
    )

    sealed interface Outcome {
        data object None : Outcome
        data class Confirmed(val pending: Pending) : Outcome
        data class RollBack(val pending: Pending, val rollbackId: String, val notice: Notice) : Outcome
        data class Stay(val pending: Pending, val retryId: String, val notice: Notice) : Outcome
        data class OriginalRestored(val restored: Boolean, val notice: Notice) : Outcome
    }

    private sealed interface Restore {
        data class Switching(val target: Pending) : Restore
        data class Recovering(val restore: PendingPageStateRestore) : Restore
    }

    @Volatile private var restore: Restore? = null
    val pending: Pending? get() = (restore as? Restore.Switching)?.target
    val rollbackId: String? get() = (restore as? Restore.Recovering)?.restore?.id

    fun restoreFor(origin: String): PendingPageStateRestore? = when (val state = restore) {
        is Restore.Switching -> state.target.takeIf { it.toOrigin == origin }?.let { PendingPageStateRestore(it.id, it.snapshot) }
        is Restore.Recovering -> state.restore
        null -> null
    }

    var notice: Notice? = null
        private set

    /** Arms a new switch. Any previous unconfirmed switch is superseded. */
    fun begin(pending: Pending) {
        restore = Restore.Switching(pending)
        notice = null
    }

    fun reset() {
        restore = null
        notice = null
    }

    fun dismissNotice() {
        notice = null
    }

    /**
     * A manual retry abandons confirmation of the pending switch but keeps the snapshot armed for the
     * next document on whichever origin the retry picks.
     */
    fun abandonForRetry(nextId: () -> String): String? {
        pending?.let { restore = Restore.Recovering(PendingPageStateRestore(nextId(), it.snapshot)) }
        if (rollbackId != null) {
            // The retry may pick another origin; the hint now describes the page that receives the snapshot.
            notice = Notice(rolledBack = false, offerPublic = false, originalRestored = null)
        } else {
            notice = null
        }
        return rollbackId
    }

    fun onRestoreResult(
        result: PageStateRestoreResult,
        canGoBack: Boolean,
        activeOrigin: String,
        publicFallbackFor: (String) -> String?,
        nextId: () -> String,
    ): Outcome {
        val current = pending
        if (current != null && result.id == current.id) {
            // A result for a document that is no longer the active target is stale: keep the switch armed.
            if (activeOrigin != current.toOrigin) return Outcome.None
            if (result.ok && result.workspace) {
                reset()
                return Outcome.Confirmed(current)
            }
            return fail(current, canGoBack, activeOrigin, publicFallbackFor, nextId)
        }
        val rollback = rollbackId
        if (rollback != null && result.id == rollback) {
            restore = null
            val updated = (notice ?: Notice(rolledBack = false, offerPublic = false)).copy(originalRestored = result.ok && result.workspace)
            notice = updated
            return Outcome.OriginalRestored(result.ok && result.workspace, updated)
        }
        return Outcome.None
    }

    /** A load error, SSL failure, non-workspace page title or timeout interrupted the pending switch. */
    fun onInterrupted(
        activeOrigin: String,
        canGoBack: Boolean,
        publicFallbackFor: (String) -> String?,
        nextId: () -> String,
    ): Outcome {
        val current = pending ?: return Outcome.None
        return fail(current, canGoBack, activeOrigin, publicFallbackFor, nextId)
    }

    private fun fail(
        current: Pending,
        canGoBack: Boolean,
        activeOrigin: String,
        publicFallbackFor: (String) -> String?,
        nextId: () -> String,
    ): Outcome {
        val id = nextId()
        restore = Restore.Recovering(PendingPageStateRestore(id, current.snapshot))
        if (activeOrigin == current.toOrigin && canGoBack && current.fromOrigin != current.toOrigin) {
            val offer = publicFallbackFor(current.fromOrigin)?.let { it != current.fromOrigin } == true
            val notice = Notice(rolledBack = true, offerPublic = offer, originalRestored = null)
            this.notice = notice
            return Outcome.RollBack(current, id, notice)
        }
        val offer = publicFallbackFor(activeOrigin)?.let { it != activeOrigin } == true
        val notice = Notice(rolledBack = false, offerPublic = offer, originalRestored = null)
        this.notice = notice
        return Outcome.Stay(current, id, notice)
    }
}

internal enum class NewIntentDecision {
    /** Incoming intent refers to the same computer already open (even over a LAN-switched origin). */
    REUSE_ACTIVE,
    /** Incoming notification refers to a host that has since been deleted. */
    IGNORE_DELETED_NOTIFICATION,
    /** Incoming intent opens a different computer or an explicit pairing link. */
    RECREATE,
}

/** Pure policy for SessionWebViewActivity.onNewIntent() and notification tap handling. */
internal object SessionIntentPolicy {
    fun decideNewIntent(
        incomingPairingUrl: String?,
        incomingOrigin: String?,
        fromNotification: Boolean,
        activeHostOrigin: String,
        activeExpectedOrigin: String,
        activeHostId: String?,
        activeHostRoutes: Set<String>,
        incomingHostId: String?,
    ): NewIntentDecision {
        if (!incomingPairingUrl.isNullOrBlank()) return NewIntentDecision.RECREATE
        val incoming = incomingOrigin?.let { HostUrlPolicy.normalizeHostOrigin(it) }
            ?: return NewIntentDecision.RECREATE
        if (fromNotification && incomingHostId == null) {
            return NewIntentDecision.IGNORE_DELETED_NOTIFICATION
        }
        val canonicalActive = HostUrlPolicy.normalizeHostOrigin(activeHostOrigin)
        val expectedActive = HostUrlPolicy.normalizeHostOrigin(activeExpectedOrigin)
        val sameHost = incoming == canonicalActive ||
            incoming == expectedActive ||
            (activeHostId != null && incomingHostId != null && activeHostId == incomingHostId) ||
            incoming in activeHostRoutes
        return if (sameHost) NewIntentDecision.REUSE_ACTIVE else NewIntentDecision.RECREATE
    }
}
