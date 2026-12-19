package com.winlin926.dshcarry.engine

import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.net.http.SslError
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.webkit.ConsoleMessage
import android.webkit.CookieManager
import android.webkit.DownloadListener
import android.webkit.SslErrorHandler
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.winlin926.dshcarry.BuildConfig
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.bridge.DshCarryNativeBridge
import com.winlin926.dshcarry.net.HostUrlPolicy
import com.winlin926.dshcarry.ui.SessionWebViewActivity
import com.winlin926.dshcarry.ui.WebViewCompatibility
import java.util.Locale

/** System WebView implementation of [SessionBrowserEngine] for the `standard` flavor. */
internal class WebViewSessionEngine(
    private val activity: ComponentActivity,
    private val host: SessionEngineHost,
    backgroundColor: Int,
    preflight: CompatPreflight,
) : SessionBrowserEngine {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val webView: WebView = WebView(activity)
    private var popupWebView: WebView? = null
    private var pendingFileCallback: ValueCallback<Array<Uri>>? = null
    private var compatChromeMajor: Int? = preflight.chromeMajor
    private var compatMode: WebViewCompatibility.CompatMode
    private var compatVerified = false

    override val view: View
        get() = webView

    init {
        val documentStartSupported = queryDocumentStartSupport()
        val decision = WebViewCompatibility.decide(readDefaultUserAgent(activity), documentStartSupported)
        compatChromeMajor = decision.chromeMajor ?: preflight.chromeMajor
        compatMode = decision.mode

        // Chromium derives the initial viewport from layout params; wrap_content can yield a 0-height viewport.
        webView.layoutParams = ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT,
        )
        webView.setBackgroundColor(backgroundColor)
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = true
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            allowFileAccess = false
            allowContentAccess = false
            allowFileAccessFromFileURLs = false
            allowUniversalAccessFromFileURLs = false
        }
        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return true
                return handleMainNavigation(uri)
            }

            override fun onReceivedSslError(view: WebView?, handler: SslErrorHandler, error: SslError?) {
                // Security invariant: never call handler.proceed().
                handler.cancel()
                host.onSslError()
            }

            override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
                if (request?.isForMainFrame == true) {
                    host.onPageError(activity.getString(R.string.session_error_load_failed, error?.errorCode ?: 0))
                }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                if (compatMode != WebViewCompatibility.CompatMode.NATIVE &&
                    !compatVerified &&
                    WebViewCompatibility.isMainAppDocument(url, host.expectedOrigin)
                ) {
                    view?.evaluateJavascript(WebViewCompatibility.VERIFY_SCRIPT) { raw ->
                        when (raw?.trim()?.trim('"')) {
                            "true" -> {
                                compatVerified = true
                                Log.i(TAG, "WebView compatibility verified (mode=$compatMode)")
                            }
                            "skip" -> {
                                // Unpaired/unavailable page at "/"; wait until the real DSH app loads.
                            }
                            else -> {
                                Log.w(TAG, "WebView polyfill verification failed (mode=$compatMode, result=$raw)")
                                host.onCompatibilityBlocked(chromeMajor = compatChromeMajor)
                            }
                        }
                    }
                }
                if (url != null) host.onLanding(url)
            }

            override fun doUpdateVisitedHistory(view: WebView?, url: String?, isReload: Boolean) {
                super.doUpdateVisitedHistory(view, url, isReload)
                if (url != null) host.onLanding(url)
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onConsoleMessage(consoleMessage: ConsoleMessage): Boolean {
                if (!BuildConfig.DEBUG) return false
                val detail = "[${consoleMessage.messageLevel()}] ${consoleMessage.message()} (${consoleMessage.sourceId()}:${consoleMessage.lineNumber()})"
                when (consoleMessage.messageLevel()) {
                    ConsoleMessage.MessageLevel.ERROR -> Log.e(TAG, detail)
                    ConsoleMessage.MessageLevel.WARNING -> Log.w(TAG, detail)
                    else -> Log.d(TAG, detail)
                }
                return true
            }

            override fun onCreateWindow(view: WebView?, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message?): Boolean {
                return createPopupReceiver(view, resultMsg)
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?,
            ): Boolean {
                pendingFileCallback?.onReceiveValue(null)
                pendingFileCallback = filePathCallback
                if (filePathCallback == null) return false
                val intent = try {
                    fileChooserParams?.createIntent()
                        ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                            addCategory(Intent.CATEGORY_OPENABLE)
                            type = "*/*"
                        }
                } catch (_: Exception) {
                    Intent(Intent.ACTION_GET_CONTENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type = "*/*"
                    }
                }
                return if (host.launchFileChooser(intent)) {
                    true
                } else {
                    pendingFileCallback = null
                    filePathCallback.onReceiveValue(null)
                    false
                }
            }
        }
        webView.setDownloadListener(DownloadListener { url, userAgent, contentDisposition, mimetype, _ ->
            host.handleDownload(url, userAgent, contentDisposition, mimetype)
        })
        webView.addJavascriptInterface(
            DshCarryNativeBridge(activity as SessionWebViewActivity, webView, host.expectedOrigin, host.appVersion),
            BRIDGE_NAME,
        )
        // Inject polyfills before page scripts when supported (Chrome 106-119). If registration fails,
        // block rather than running without required APIs.
        if (compatMode == WebViewCompatibility.CompatMode.DOCUMENT_START) {
            if (!tryRegisterCompatScript(webView)) {
                Log.w(TAG, "DOCUMENT_START_SCRIPT registration failed; blocking legacy WebView")
                host.onCompatibilityBlocked(chromeMajor = compatChromeMajor)
            }
        }
    }

    override fun setBackgroundColor(color: Int) {
        webView.setBackgroundColor(color)
    }

    override fun ensureLayoutParams() {
        val lp = webView.layoutParams
        if (lp == null || lp.width != ViewGroup.LayoutParams.MATCH_PARENT || lp.height != ViewGroup.LayoutParams.MATCH_PARENT) {
            webView.layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
        }
    }

    override fun loadInitial() {
        webView.loadUrl(host.initialUrl)
    }

    override fun reloadOrLoadInitial() {
        compatVerified = false
        val current = webView.url
        if (current != null) webView.reload() else webView.loadUrl(host.initialUrl)
    }

    override fun canGoBack(): Boolean = webView.canGoBack()

    override fun goBack() {
        webView.goBack()
    }

    override fun hasPopup(): Boolean = popupWebView != null

    override fun dismissPopup() {
        popupWebView?.let { dismissPopupView(it) }
    }

    override fun deliverFileChooserResult(resultCode: Int, data: Intent?) {
        val callback = pendingFileCallback ?: return
        pendingFileCallback = null
        if (resultCode != ComponentActivity.RESULT_OK || data == null) {
            callback.onReceiveValue(null)
            return
        }
        val uris = ArrayList<Uri>()
        val clip = data.clipData
        if (clip != null) {
            for (i in 0 until clip.itemCount) {
                clip.getItemAt(i).uri?.let { uris.add(it) }
            }
        } else {
            data.data?.let { uris.add(it) }
        }
        callback.onReceiveValue(if (uris.isEmpty()) null else uris.toTypedArray())
    }

    override fun notifyStateChanged() {
        webView.post {
            try {
                webView.evaluateJavascript("window.dispatchEvent(new Event('focus'))", null)
            } catch (_: Exception) {
                // Page may be tearing down.
            }
        }
    }

    override fun onResume() {
        webView.onResume()
    }

    override fun onPause() {
        runCatching { CookieManager.getInstance().flush() }
        webView.onPause()
    }

    override fun destroy() {
        pendingFileCallback?.onReceiveValue(null)
        pendingFileCallback = null
        dismissPopup()
        webView.removeJavascriptInterface(BRIDGE_NAME)
        webView.stopLoading()
        webView.destroy()
    }

    @SuppressLint("RequiresFeature") // Guarded immediately below; lint cannot follow the try/catch preflight.
    private fun tryRegisterCompatScript(wv: WebView): Boolean {
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) return false
        return try {
            WebViewCompat.addDocumentStartJavaScript(
                wv,
                WebViewCompatibility.COMPAT_SCRIPT,
                setOf(host.expectedOrigin),
            )
            true
        } catch (e: RuntimeException) {
            Log.w(TAG, "Document-start compatibility injection failed", e)
            false
        }
    }

    private fun handleMainNavigation(uri: Uri): Boolean {
        val scheme = uri.scheme?.lowercase(Locale.ROOT)
        if (scheme != "http" && scheme != "https") {
            if (scheme in EngineSchemes.SAFE_EXTERNAL_SCHEMES) host.openExternalScheme(uri)
            return true
        }
        val url = uri.toString()
        if (!HostUrlPolicy.sameOrigin(url, host.expectedOrigin)) {
            host.openExternalUrl(uri)
            return true
        }
        if (HostUrlPolicy.isWorkspacePreviewUrl(url, host.expectedOrigin)) {
            if (!host.openPreview(url)) host.openExternalUrl(uri)
            return true
        }
        return false
    }

    private fun createPopupReceiver(source: WebView?, resultMsg: Message?): Boolean {
        if (source == null || resultMsg == null) return false
        dismissPopup()
        val popup = WebView(activity)
        // Lightweight receiver: no bridge, no file/content access, never loads arbitrary origins.
        popup.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = false
            allowFileAccess = false
            allowContentAccess = false
            allowFileAccessFromFileURLs = false
            allowUniversalAccessFromFileURLs = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setSupportMultipleWindows(false)
            javaScriptCanOpenWindowsAutomatically = false
            mediaPlaybackRequiresUserGesture = true
        }
        popup.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(popupView: WebView?, request: WebResourceRequest?): Boolean {
                val url = request?.url?.toString() ?: return true
                if (url == "about:blank") return false
                return routePopupUrl(popup, url)
            }

            override fun onPageStarted(popupView: WebView?, url: String?, favicon: Bitmap?) {
                super.onPageStarted(popupView, url, favicon)
                if (url.isNullOrEmpty() || url == "about:blank" || isAllowedBlob(url)) return
                if (routePopupUrl(popup, url)) popupView?.stopLoading()
            }

            override fun onReceivedSslError(popupView: WebView?, handler: SslErrorHandler, error: SslError?) {
                handler.cancel()
                dismissPopupView(popup)
            }
        }
        popup.webChromeClient = object : WebChromeClient() {
            override fun onCloseWindow(window: WebView?) {
                if (window != null) dismissPopupView(window)
            }
        }
        popupWebView = popup
        val contentRoot = activity.findViewById<ViewGroup>(android.R.id.content)
        popup.fitsSystemWindows = true
        popup.setBackgroundColor(Color.WHITE)
        contentRoot.addView(
            popup,
            ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
        )
        val transport = resultMsg.obj as? WebView.WebViewTransport
        if (transport == null) {
            dismissPopupView(popup)
            return false
        }
        transport.webView = popup
        resultMsg.sendToTarget()
        return true
    }

    private fun routePopupUrl(popup: WebView, url: String): Boolean {
        if (isAllowedBlob(url)) return false
        val uri = Uri.parse(url)
        val scheme = uri.scheme?.lowercase(Locale.ROOT)
        if (scheme != "http" && scheme != "https") {
            dismissPopupView(popup)
            return true
        }
        if (HostUrlPolicy.sameOrigin(url, host.expectedOrigin) && HostUrlPolicy.isWorkspacePreviewUrl(url, host.expectedOrigin)) {
            if (!host.openPreview(url)) host.openExternalUrl(uri)
        } else {
            host.openExternalUrl(uri)
        }
        dismissPopupView(popup)
        return true
    }

    private fun isAllowedBlob(url: String): Boolean =
        EngineSchemes.isAllowedBlobUrl(url, host.expectedOrigin, HostUrlPolicy::sameOrigin)

    private fun dismissPopupView(popup: WebView) {
        if (popupWebView === popup) popupWebView = null
        popup.stopLoading()
        (popup.parent as? ViewGroup)?.removeView(popup)
        mainHandler.postDelayed({ runCatching { popup.destroy() } }, 100)
    }

    companion object {
        private const val BRIDGE_NAME = "dshCarryNative"
        private const val TAG = "DshCarryWebView"

        private fun readDefaultUserAgent(context: Context): String? = try {
            WebSettings.getDefaultUserAgent(context)
        } catch (e: Exception) {
            Log.w(TAG, "Unable to read default WebView user agent", e)
            null
        }

        private fun queryDocumentStartSupport(): Boolean = try {
            WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
        } catch (e: RuntimeException) {
            Log.w(TAG, "Unable to query DOCUMENT_START_SCRIPT support", e)
            false
        }

        fun prepareCompatibility(context: Context): CompatPreflight {
            val documentStartSupported = queryDocumentStartSupport()
            val decision = WebViewCompatibility.decide(readDefaultUserAgent(context), documentStartSupported)
            Log.i(
                TAG,
                "WebView compat decision: Chrome/${decision.chromeMajor ?: "unknown"}, documentStart=$documentStartSupported, mode=${decision.mode}",
            )
            return CompatPreflight(chromeMajor = decision.chromeMajor, mustBlock = decision.mustBlock)
        }
    }
}
