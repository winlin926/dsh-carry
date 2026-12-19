package com.winlin926.dshcarry.engine

import android.content.Context
import androidx.activity.ComponentActivity
import org.mozilla.geckoview.GeckoRuntime

/**
 * Factory backed by bundled Mozilla GeckoView 150 (`arm64-v8a`).
 */
object BrowserEngineFactory {
    const val ENGINE_LABEL: String = "GeckoView 150"

    fun enableDebugInspection() {
        // Configured on GeckoRuntimeSettings inside GeckoRuntimeHolder using BuildConfig.DEBUG.
    }

    fun createSessionEngine(
        activity: ComponentActivity,
        host: SessionEngineHost,
        backgroundColor: Int,
    ): SessionBrowserEngine = GeckoSessionEngine(activity, host, backgroundColor)

    fun createPreviewEngine(
        activity: ComponentActivity,
        host: PreviewEngineHost,
        backgroundColor: Int,
    ): PreviewBrowserEngine = GeckoPreviewEngine(activity, host, backgroundColor)

    fun cookieStore(context: Context): EngineCookieStore {
        GeckoRuntimeHolder.initContext(context.applicationContext)
        return GeckoCookieStore
    }

    internal fun runtime(context: Context): GeckoRuntime = GeckoRuntimeHolder.getOrCreate(context.applicationContext)
}
