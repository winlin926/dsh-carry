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
}
