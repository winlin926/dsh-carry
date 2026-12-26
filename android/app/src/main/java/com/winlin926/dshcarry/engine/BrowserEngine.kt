package com.winlin926.dshcarry.engine

import android.content.Intent
import android.net.Uri
import android.view.View
import com.winlin926.dshcarry.ui.PageStateSnapshot
import com.winlin926.dshcarry.ui.PageStateRestoreResult
import com.winlin926.dshcarry.ui.PendingPageStateRestore
import java.util.Locale

/** Callbacks from a [SessionBrowserEngine] back to the hosting activity. */
interface SessionEngineHost {
    val expectedOrigin: String
    val initialUrl: String
    val appVersion: String

    fun onPageError(message: String)
    fun onEngineStopped()
    fun onSslError()
    fun onPageStarted(url: String)
    fun onPageFinished(success: Boolean)
    fun onLanding(url: String)
    fun onPageTitle(title: String?)
    fun openExternalUrl(uri: Uri)
    fun openExternalScheme(uri: Uri)
    fun openPreview(url: String): Boolean
    fun launchFileChooser(intent: Intent): Boolean
    fun handleDownload(url: String, userAgent: String?, contentDisposition: String?, mimetype: String?)

    // Native bridge actions (always invoked on the main thread after origin validation).
    fun applyKeepScreenOn(enabled: Boolean): Boolean
    fun getBackgroundNotifyStateJson(): String
    fun setBackgroundNotifyEnabled(enabled: Boolean): Boolean
    fun returnToHostList(clearTask: Boolean)
    fun openAppSettings(routes: Boolean = false): Boolean = false
    val routePreference: String get() = ""
    fun openAppUpdate(): Boolean = false

    /** Startup progress reported by the web boot script over the native bridge. */
    fun onBootState(state: SessionBootState)

    /** Cold-start milestone reported by the web boot script over the native bridge. */
    fun onLaunchTiming(json: String)
    fun onAccessRevoked() {}

    /** Remembered LAN route being probed in parallel with Gecko initialization, if any. */
    val lanEntryTarget: String? get() = null

    /** True when one or more alternate fast-entry candidates are being probed in parallel. */
    val hasAlternateEntryProbe: Boolean get() = lanEntryTarget != null

    /** Blocks until the LAN probe settles (or timeout) and returns the healthy LAN origin, if any. */
    fun awaitLanEntry(timeoutMs: Long): String? = null

    /**
     * Resolves the first fingerprint-verified AND authorized alternate entry candidate off the UI thread.
     * Defaults to the legacy single-target await + authorize flow.
     */
    fun awaitAuthorizedAlternateEntry(timeoutMs: Long): String? =
        awaitLanEntry(timeoutMs)?.takeIf { authorizeEntry(it) }

    /** Called off the UI thread, after discovery and extension startup. */
    fun authorizeEntry(origin: String): Boolean = false

    /** Switches this launch from the canonical Host origin to its verified LAN entry origin. */
    fun useLanEntry(origin: String) {}
    val canReturnToPublic: Boolean
    fun confirmPublicEntry()

    /** Called off the UI thread when network is cellular/unknown + VPN to short-probe active LAN reachability. */
    fun probeActiveLanOverVpn(timeoutMs: Long): Boolean = false

    /** Called on the main thread after debounced network state changes (with VPN LAN probe outcome when applicable). */
    fun onNetworkStateChanged(state: NetworkState, lanReachableOverVpn: Boolean?) {}

    /**
     * Pending page-state transfer to restore once the switched origin connects its bridge.
     * It is a peek: the host only drops the snapshot after a confirmed restore or a settled rollback.
     */
    fun pendingPageStateRestore(): PendingPageStateRestore? = null

    /** Called on the main thread when the pending restore settled on the target document. */
    fun onPageStateRestoreResult(result: PageStateRestoreResult) {}

    /** Reachable alternate entry that lacked authorization, when no authorized alternate was found. */
    fun consumeUnauthorizedAlternateEntry(): String? = null

    /** Called on the main thread right after the session switched to a reachable but unauthorized entry. */
    fun onAlternateEntryUnauthorized(origin: String) {}
}

/** Boot stages shared with the web boot script (`reportBootState` payload). */
enum class BootStage(val wireName: String) {
    CONNECTING("connecting"),
    DOWNLOADING("downloading"),
    UPDATING("updating"),
    OPENING("opening"),
    READY("ready"),
    FAILED("failed"),
    ;

    companion object {
        fun fromWire(raw: String?): BootStage? {
            val normalized = raw?.trim()?.lowercase(Locale.ROOT) ?: return null
            return entries.firstOrNull { it.wireName == normalized }
        }
    }
}

/** Validated boot state: [progress] is clamped to 0..1 when present, [label] is human copy. */
data class SessionBootState(
    val stage: BootStage,
    val progress: Float? = null,
    val label: String? = null,
    val done: Int? = null,
    val total: Int? = null,
)

/** Only the bundled extension can confirm the foreground conversation. */
sealed interface WebBackResult {
    data object Handled : WebBackResult
    data object Unknown : WebBackResult
    data object History : WebBackResult
    data class Home(val document: Long, val generation: Int) : WebBackResult
}

/** Main session rendering engine abstraction backed by GeckoView. */
interface SessionBrowserEngine {
    val view: View

    fun setBackgroundColor(color: Int)
    fun loadInitial()
    fun reloadOrLoadInitial()

    /** Navigates to a retry-selected origin after a failed/stalled launch. */
    fun loadUrl(url: String)
    fun canGoBack(): Boolean
    fun goBack()
    fun clearTextSelection(): Boolean
    fun onKeyboardHidden()
    fun dispatchBackToWeb(timeoutMs: Long = 500L, onResult: (WebBackResult) -> Unit)
    fun hasPopup(): Boolean
    fun dismissPopup()
    fun deliverFileChooserResult(resultCode: Int, data: Intent?)
    fun clearAssetCaches(onComplete: (Boolean) -> Unit = {}) {}
    fun inspectPageState(timeoutMs: Long = 1_500L, onResult: (PageStateSnapshot?) -> Unit) {
        onResult(null)
    }
    /** Stops an in-flight page-state restore on the current document without a result. */
    fun cancelPageStateRestore() {}
    fun notifyStateChanged()
    fun onResume()
    fun onPause()
    fun destroy()
}

/** Callbacks from an isolated [PreviewBrowserEngine] back to PreviewActivity. */
interface PreviewEngineHost {
    val expectedOrigin: String
    val initialUrl: String

    fun onUrlChanged(url: String)
    fun onTitleChanged(title: String?)
    fun onEngineStopped()
    fun onSslError()
    fun onLoadError(errorCode: Int)
    fun onLoadStarted()
    fun onProgressChanged(progress: Int)
    fun onLoadFinished(success: Boolean)
}

/** Isolated preview rendering engine. Implementations must never attach a native JS bridge. */
interface PreviewBrowserEngine {
    val view: View

    fun setBackgroundColor(color: Int)
    fun ensureLayoutParams()
    fun loadInitial()
    fun reloadOrLoadInitial()
    fun canGoBack(): Boolean
    fun goBack()
    fun onResume()
    fun onPause()
    fun destroy()
}

/** Engine-scoped cookie access and cleanup. Cookie values must never be persisted or logged. */
interface EngineCookieStore {
    /**
     * Returns the Cookie header string for [urlOrOrigin], or null when unavailable.
     * Call from a background thread when possible (GeckoView reads cookies asynchronously).
     */
    fun getCookieHeader(urlOrOrigin: String): String?

    /**
     * Returns the Cookie header only when the browser engine is already active in memory,
     * never booting GeckoRuntime on a cold background restart.
     */
    fun getCookieHeaderIfReady(urlOrOrigin: String): String? = getCookieHeader(urlOrOrigin)

    /** True when the underlying browser runtime is already initialized in this process. */
    fun isRuntimeReady(): Boolean = true

    /** Expires/clears all cookies and site data belonging to [origin]. */
    fun clearForOrigin(origin: String)

    /** Best-effort persistence flush for the active cookie store. */
    fun flush()
}

internal object EngineSchemes {
    val SAFE_EXTERNAL_SCHEMES = setOf("tel", "mailto", "sms", "geo")

    fun isAllowedBlobUrl(url: String, expectedOrigin: String, sameOrigin: (String, String) -> Boolean): Boolean {
        if (!url.startsWith("blob:", ignoreCase = true)) return false
        val inner = url.substring("blob:".length)
        return sameOrigin(inner, expectedOrigin)
    }
}
