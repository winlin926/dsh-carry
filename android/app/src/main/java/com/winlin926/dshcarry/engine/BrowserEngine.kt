package com.winlin926.dshcarry.engine

import android.content.Intent
import android.net.Uri
import android.view.View

/**
 * Result of pre-flight engine compatibility checks before loading a session.
 * The `gecko` flavor always returns [NATIVE] since it bundles its own modern engine.
 */
data class CompatPreflight(
    val chromeMajor: Int? = null,
    val mustBlock: Boolean = false,
)

/** Callbacks from a [SessionBrowserEngine] back to the hosting activity. */
interface SessionEngineHost {
    val expectedOrigin: String
    val initialUrl: String
    val appVersion: String

    fun onPageError(message: String)
    fun onSslError()
    fun onLanding(url: String)
    fun onCompatibilityBlocked(chromeMajor: Int?)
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
}

/** Main session rendering engine abstraction implemented per product flavor (`standard` vs `gecko`). */
interface SessionBrowserEngine {
    val view: View

    fun setBackgroundColor(color: Int)
    fun ensureLayoutParams()
    fun loadInitial()
    fun reloadOrLoadInitial()
    fun canGoBack(): Boolean
    fun goBack()
    fun hasPopup(): Boolean
    fun dismissPopup()
    fun deliverFileChooserResult(resultCode: Int, data: Intent?)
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
    fun onSslError()
    fun onLoadError(errorCode: Int)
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
