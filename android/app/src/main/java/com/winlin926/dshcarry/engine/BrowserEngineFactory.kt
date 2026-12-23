package com.winlin926.dshcarry.engine

import android.content.Context
import androidx.activity.ComponentActivity
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import org.mozilla.geckoview.GeckoRuntime
import org.mozilla.geckoview.GeckoView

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

    // GeckoView 150 creates a SurfaceView by default. Its SurfaceHolder callbacks rebind
    // the existing display on return from background. setViewBackend would replace it.
    internal fun createSessionView(activity: ComponentActivity): GeckoView = GeckoView(activity)

    internal fun createPreviewView(activity: ComponentActivity): GeckoView {
        val view = GeckoView(activity)
        // TextureView follows Compose IME insets. After a full stop its old buffer can stay
        // black until the next page mutation. Replace only the surface, keeping the session.
        view.setViewBackend(GeckoView.BACKEND_TEXTURE_VIEW)
        activity.lifecycle.addObserver(object : DefaultLifecycleObserver {
            private var stopped = false

            override fun onStop(owner: LifecycleOwner) {
                stopped = true
            }

            override fun onStart(owner: LifecycleOwner) {
                if (!stopped) return
                stopped = false
                view.setViewBackend(GeckoView.BACKEND_TEXTURE_VIEW)
            }
        })
        return view
    }

    internal fun runtime(context: Context): GeckoRuntime = GeckoRuntimeHolder.getOrCreate(context.applicationContext)
}
