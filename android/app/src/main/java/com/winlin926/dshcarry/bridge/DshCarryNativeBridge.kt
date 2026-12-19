package com.winlin926.dshcarry.bridge

import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebView
import com.winlin926.dshcarry.BuildConfig
import com.winlin926.dshcarry.net.HostUrlPolicy
import com.winlin926.dshcarry.ui.SessionWebViewActivity
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/** v1 JS bridge. Every @JavascriptInterface call validates the live page URL on the main thread. */
class DshCarryNativeBridge(
    private val activity: SessionWebViewActivity,
    private val webView: WebView,
    private val expectedOrigin: String,
    private val appVersion: String = BuildConfig.VERSION_NAME,
) {
    private val mainHandler = Handler(Looper.getMainLooper())

    @JavascriptInterface
    fun getBridgeVersion(): Int = onMainAuthorized(0) { 1 }

    @JavascriptInterface
    fun getPlatform(): String = onMainAuthorized("") { "android" }

    @JavascriptInterface
    fun getAppVersion(): String = onMainAuthorized("") { appVersion }

    @JavascriptInterface
    fun setKeepScreenOn(enabled: Boolean): Boolean = onMainAuthorized(false) {
        activity.applyKeepScreenOn(enabled)
    }

    @JavascriptInterface
    fun openPreview(url: String?): Boolean = onMainAuthorized(false) {
        val raw = url?.trim().orEmpty()
        if (raw.isEmpty()) return@onMainAuthorized false
        // The web app passes an absolute URL; also accept a single-slash same-origin path.
        val target = if (raw.startsWith("/") && !raw.startsWith("//")) expectedOrigin + raw else raw
        if (!HostUrlPolicy.isWorkspacePreviewUrl(target, expectedOrigin)) return@onMainAuthorized false
        activity.startPreview(target, expectedOrigin)
    }

    @JavascriptInterface
    fun openHostList() {
        onMainAuthorized(Unit) {
            activity.returnToHostList(clearTask = true)
            Unit
        }
    }

    @JavascriptInterface
    fun getBackgroundNotifyState(): String = onMainAuthorized("""{"enabled":false,"permissionGranted":false}""") {
        activity.getBackgroundNotifyStateJson()
    }

    @JavascriptInterface
    fun setBackgroundNotifyEnabled(enabled: Boolean): Boolean = onMainAuthorized(false) {
        activity.setBackgroundNotifyEnabledFromBridge(enabled)
    }

    /** Must only be called on the main thread: this is the only place the bridge reads webView.url. */
    private fun isCurrentPageAuthorized(): Boolean {
        if (Looper.myLooper() != Looper.getMainLooper()) return false
        val current = webView.url ?: return false
        return HostUrlPolicy.sameOrigin(current, expectedOrigin)
    }

    private fun <T> onMainAuthorized(fallback: T, block: () -> T): T {
        if (Looper.myLooper() == Looper.getMainLooper()) {
            return if (isCurrentPageAuthorized()) block() else fallback
        }
        val latch = CountDownLatch(1)
        val result = AtomicReference<T>(fallback)
        val posted = mainHandler.post {
            try {
                if (isCurrentPageAuthorized()) {
                    result.set(block())
                }
            } catch (_: Exception) {
                // Keep the safe fallback; never surface exceptions or URLs to the page.
            } finally {
                latch.countDown()
            }
        }
        if (!posted) return fallback
        return try {
            if (!latch.await(2, TimeUnit.SECONDS)) fallback else result.get()
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
            fallback
        }
    }
}
