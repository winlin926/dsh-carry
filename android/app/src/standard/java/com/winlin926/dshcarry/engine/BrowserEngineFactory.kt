package com.winlin926.dshcarry.engine

import android.content.Context
import android.webkit.WebView
import androidx.activity.ComponentActivity

/**
 * Standard flavor factory backed by Android System WebView.
 * Contains zero references to GeckoView.
 */
object BrowserEngineFactory {
    const val ENGINE_LABEL: String = "System WebView"

    fun enableDebugInspection() {
        WebView.setWebContentsDebuggingEnabled(true)
    }

    fun prepareCompatibility(context: Context): CompatPreflight {
        return WebViewSessionEngine.prepareCompatibility(context)
    }

    fun createSessionEngine(
        activity: ComponentActivity,
        host: SessionEngineHost,
        backgroundColor: Int,
        initialPreflight: CompatPreflight,
    ): SessionBrowserEngine = WebViewSessionEngine(activity, host, backgroundColor, initialPreflight)

    fun createPreviewEngine(
        activity: ComponentActivity,
        host: PreviewEngineHost,
        backgroundColor: Int,
    ): PreviewBrowserEngine = WebViewPreviewEngine(activity, host, backgroundColor)

    fun cookieStore(context: Context): EngineCookieStore = WebViewCookieStore
}
