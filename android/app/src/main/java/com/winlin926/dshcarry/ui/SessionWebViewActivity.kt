package com.winlin926.dshcarry.ui

import android.Manifest
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.net.Uri
import android.net.http.SslError
import android.os.Bundle
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.DownloadListener
import android.webkit.SslErrorHandler
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.winlin926.dshcarry.BuildConfig
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.bridge.DshCarryNativeBridge
import com.winlin926.dshcarry.data.HostStore
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.net.DiscoveryClient
import com.winlin926.dshcarry.net.HostUrlPolicy
import com.winlin926.dshcarry.notify.NotificationMonitorService
import com.winlin926.dshcarry.notify.NotificationPrefs
import org.json.JSONObject
import java.util.Locale

/** Main session WebView. The only WebView that receives the dshCarryNative bridge. */
class SessionWebViewActivity : ComponentActivity() {
    private lateinit var store: HostStore
    private var expectedOrigin: String = ""
    private var initialUrl: String? = null
    private var invalidLaunchMessage: String? = null
    private var webView: WebView? = null
    private var popupWebView: WebView? = null
    private var pendingFileCallback: ValueCallback<Array<Uri>>? = null
    private var pageError by mutableStateOf<String?>(null)
    private var lastDiscoveryAt: Long = 0L
    private val mainHandler = Handler(Looper.getMainLooper())
    private val landingLock = Any()
    private var pendingBackgroundNotifyEnable = false
    private var pendingTargetOrigin: String? = null
    private var pendingTargetName: String? = null

    private val fileChooserLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        deliverFileChooserResult(result.resultCode, result.data)
    }
    private val notificationPermissionLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        onNotificationPermissionResult(granted)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        store = HostStore(applicationContext)
        parseLaunchIntent(intent)
        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true)
        }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val wv = webView
                if (wv != null && wv.canGoBack()) {
                    wv.goBack()
                } else {
                    returnToHostList(clearTask = false)
                }
            }
        })
        setContent {
            DshCarryTheme {
                val pageBackground = dshPageBackground()
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(pageBackground)
                        .statusBarsPadding()
                        .navigationBarsPadding()
                        .imePadding(),
                ) {
                    if (expectedOrigin.isNotEmpty() && initialUrl != null) {
                        AndroidView(
                            factory = { createMainWebView(pageBackground.toArgb()) },
                            update = { wv ->
                                wv.setBackgroundColor(pageBackground.toArgb())
                                val lp = wv.layoutParams
                                if (lp == null || lp.width != ViewGroup.LayoutParams.MATCH_PARENT || lp.height != ViewGroup.LayoutParams.MATCH_PARENT) {
                                    wv.layoutParams = ViewGroup.LayoutParams(
                                        ViewGroup.LayoutParams.MATCH_PARENT,
                                        ViewGroup.LayoutParams.MATCH_PARENT,
                                    )
                                }
                            },
                            modifier = Modifier.fillMaxSize(),
                        )
                        pageError?.let { message ->
                            ErrorOverlay(
                                message = message,
                                onRetry = { retryLoad() },
                                onBack = { returnToHostList(clearTask = false) },
                            )
                        }
                    } else {
                        ErrorOverlay(
                            message = invalidLaunchMessage ?: stringResource(R.string.session_error_unable_to_open),
                            onRetry = null,
                            onBack = { returnToHostList(clearTask = false) },
                        )
                    }
                }
            }
        }
    }

    private fun parseLaunchIntent(intent: Intent?) {
        expectedOrigin = ""
        initialUrl = null
        invalidLaunchMessage = null
        val pairingRaw = intent?.getStringExtra(EXTRA_PAIRING_URL)
        val originRaw = intent?.getStringExtra(EXTRA_ORIGIN)
        when {
            !pairingRaw.isNullOrBlank() -> {
                val link = HostUrlPolicy.parsePairingUrl(pairingRaw)
                if (link == null) {
                    invalidLaunchMessage = getString(R.string.session_error_invalid_pairing)
                } else {
                    expectedOrigin = link.origin
                    initialUrl = link.url
                }
            }
            !originRaw.isNullOrBlank() -> {
                val origin = HostUrlPolicy.normalizeHostOrigin(originRaw)
                if (origin == null) {
                    invalidLaunchMessage = getString(R.string.session_error_invalid_origin)
                } else {
                    expectedOrigin = origin
                    initialUrl = "$origin/"
                    registerHost(origin)
                }
            }
            else -> invalidLaunchMessage = getString(R.string.session_error_missing_address)
        }
    }

    private fun registerHost(origin: String) {
        val host = Uri.parse(origin).host ?: origin
        val kind = if (HostUrlPolicy.isPrivateOrLoopbackHost(host)) HostRecord.KIND_LAN else HostRecord.KIND_GATEWAY
        store.upsertOrigin(origin, defaultName = host, defaultKind = kind)
    }

    /** Called by DshCarryNativeBridge on the main thread after its origin check. */
    fun getBackgroundNotifyStateJson(): String {
        val prefs = NotificationPrefs(applicationContext)
        return JSONObject()
            .put("enabled", prefs.getEnabled())
            .put("permissionGranted", NotificationMonitorService.hasNotificationPermission(this))
            .toString()
    }

    /** Called by DshCarryNativeBridge on the main thread after its origin check. */
    fun setBackgroundNotifyEnabledFromBridge(enabled: Boolean): Boolean {
        val prefs = NotificationPrefs(applicationContext)
        if (!enabled) {
            pendingBackgroundNotifyEnable = false
            pendingTargetOrigin = null
            pendingTargetName = null
            NotificationMonitorService.stop(this)
            refreshBackgroundNotifyUi()
            return true
        }
        val origin = HostUrlPolicy.normalizeHostOrigin(expectedOrigin) ?: return false
        val name = store.findByOrigin(origin)?.name?.trim()?.takeIf { it.isNotEmpty() }
            ?: Uri.parse(origin).host
            ?: origin
        if (!prefs.setTarget(origin, name)) return false
        prefs.setEnabled(true)
        val runtimePermissionNeeded = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        if (!runtimePermissionNeeded) {
            if (!NotificationMonitorService.hasNotificationPermission(this) || !NotificationMonitorService.start(this)) {
                prefs.setEnabled(false)
                refreshBackgroundNotifyUi()
                return false
            }
            refreshBackgroundNotifyUi()
            return true
        }
        pendingBackgroundNotifyEnable = true
        pendingTargetOrigin = origin
        pendingTargetName = name
        return try {
            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            true
        } catch (_: Exception) {
            pendingBackgroundNotifyEnable = false
            pendingTargetOrigin = null
            pendingTargetName = null
            prefs.setEnabled(false)
            refreshBackgroundNotifyUi()
            false
        }
    }

    private fun onNotificationPermissionResult(granted: Boolean) {
        val shouldEnable = pendingBackgroundNotifyEnable
        pendingBackgroundNotifyEnable = false
        val prefs = NotificationPrefs(applicationContext)
        if (granted && shouldEnable) {
            val origin = pendingTargetOrigin ?: expectedOrigin
            val name = pendingTargetName ?: Uri.parse(origin).host ?: origin
            pendingTargetOrigin = null
            pendingTargetName = null
            if (!prefs.setTarget(origin, name) || !NotificationMonitorService.enable(this, origin, name)) {
                prefs.setEnabled(false)
                Toast.makeText(this, getString(R.string.notify_enable_failed), Toast.LENGTH_SHORT).show()
            }
        } else if (!granted) {
            pendingTargetOrigin = null
            pendingTargetName = null
            prefs.setEnabled(false)
            Toast.makeText(this, getString(R.string.notify_permission_denied), Toast.LENGTH_SHORT).show()
        }
        refreshBackgroundNotifyUi()
    }

    private fun refreshBackgroundNotifyUi() {
        val wv = webView ?: return
        wv.post {
            try {
                wv.evaluateJavascript("window.dispatchEvent(new Event('focus'))", null)
            } catch (_: Exception) {
                // The page may be tearing down; the next focus/visibility event will refresh the switch.
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val previousOrigin = expectedOrigin
        val previousUrl = initialUrl
        setIntent(intent)
        parseLaunchIntent(intent)
        if (expectedOrigin != previousOrigin || initialUrl != previousUrl) {
            pageError = null
            recreate()
        }
    }

    private fun createMainWebView(backgroundColor: Int): WebView {
        val wv = WebView(this)
        // Chromium derives the initial viewport from layout params; wrap_content can yield a 0-height viewport.
        wv.layoutParams = ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT,
        )
        wv.setBackgroundColor(backgroundColor)
        wv.settings.apply {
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
        wv.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return true
                return handleMainNavigation(uri)
            }

            override fun onReceivedSslError(view: WebView?, handler: SslErrorHandler, error: SslError?) {
                // Security invariant: never call handler.proceed().
                handler.cancel()
                showPageError(getString(R.string.session_error_ssl))
            }

            override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
                if (request?.isForMainFrame == true) {
                    showPageError(getString(R.string.session_error_load_failed, error?.errorCode ?: 0))
                }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                handleLanding(url)
            }

            override fun doUpdateVisitedHistory(view: WebView?, url: String?, isReload: Boolean) {
                super.doUpdateVisitedHistory(view, url, isReload)
                handleLanding(url)
            }
        }
        wv.webChromeClient = object : WebChromeClient() {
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
                return try {
                    fileChooserLauncher.launch(intent)
                    true
                } catch (_: Exception) {
                    pendingFileCallback = null
                    filePathCallback.onReceiveValue(null)
                    false
                }
            }
        }
        wv.setDownloadListener(DownloadListener { url, userAgent, contentDisposition, mimetype, _ ->
            handleDownload(url, userAgent, contentDisposition, mimetype)
        })
        wv.addJavascriptInterface(
            DshCarryNativeBridge(this, wv, expectedOrigin, BuildConfig.VERSION_NAME),
            BRIDGE_NAME,
        )
        // Android 8+ devices may ship an older System WebView lacking newer JS APIs used by DSH.
        // Inject standard polyfills at document-start, scoped to the paired origin only.
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            try {
                WebViewCompat.addDocumentStartJavaScript(wv, COMPAT_SCRIPT, setOf(expectedOrigin))
            } catch (_: RuntimeException) {
                // Best-effort compatibility; never block the session on an unsupported WebView build.
            }
        }
        webView = wv
        wv.loadUrl(initialUrl!!)
        return wv
    }

    private fun handleMainNavigation(uri: Uri): Boolean {
        val scheme = uri.scheme?.lowercase(Locale.ROOT)
        if (scheme != "http" && scheme != "https") {
            if (scheme in SAFE_EXTERNAL_SCHEMES) openExternalScheme(uri)
            return true
        }
        val url = uri.toString()
        if (!HostUrlPolicy.sameOrigin(url, expectedOrigin)) {
            openInBrowser(uri)
            return true
        }
        if (HostUrlPolicy.isWorkspacePreviewUrl(url, expectedOrigin)) {
            if (!openPreview(url)) openInBrowser(uri)
            return true
        }
        return false
    }

    private fun createPopupReceiver(source: WebView?, resultMsg: Message?): Boolean {
        if (source == null || resultMsg == null) return false
        popupWebView?.let { dismissPopup(it) }
        val popup = WebView(this)
        // Lightweight receiver: no bridge, no file/content access, never loads the target itself.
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
                if (url.isNullOrEmpty() || url == "about:blank") return
                if (routePopupUrl(popup, url)) popupView?.stopLoading()
            }

            override fun onReceivedSslError(popupView: WebView?, handler: SslErrorHandler, error: SslError?) {
                handler.cancel()
                dismissPopup(popup)
            }
        }
        popup.webChromeClient = WebChromeClient()
        popupWebView = popup
        val contentRoot = findViewById<ViewGroup>(android.R.id.content)
        contentRoot.addView(popup, ViewGroup.LayoutParams(1, 1))
        popup.visibility = View.INVISIBLE
        val transport = resultMsg.obj as? WebView.WebViewTransport
        if (transport == null) {
            dismissPopup(popup)
            return false
        }
        transport.webView = popup
        resultMsg.sendToTarget()
        return true
    }

    private fun routePopupUrl(popup: WebView, url: String): Boolean {
        val uri = Uri.parse(url)
        val scheme = uri.scheme?.lowercase(Locale.ROOT)
        if (scheme != "http" && scheme != "https") {
            dismissPopup(popup)
            return true
        }
        if (HostUrlPolicy.sameOrigin(url, expectedOrigin) && HostUrlPolicy.isWorkspacePreviewUrl(url, expectedOrigin)) {
            if (!openPreview(url)) openInBrowser(uri)
        } else {
            openInBrowser(uri)
        }
        dismissPopup(popup)
        return true
    }

    private fun dismissPopup(popup: WebView) {
        if (popupWebView === popup) popupWebView = null
        popup.stopLoading()
        (popup.parent as? ViewGroup)?.removeView(popup)
        mainHandler.postDelayed({ runCatching { popup.destroy() } }, 100)
    }

    private fun handleDownload(url: String, userAgent: String?, contentDisposition: String?, mimetype: String?) {
        val uri = Uri.parse(url)
        val scheme = uri.scheme?.lowercase(Locale.ROOT)
        if (scheme != "http" && scheme != "https") {
            Toast.makeText(this, getString(R.string.session_toast_download_blocked), Toast.LENGTH_SHORT).show()
            return
        }
        if (HostUrlPolicy.normalizeHostOrigin(url) == null) {
            Toast.makeText(this, getString(R.string.session_toast_download_blocked), Toast.LENGTH_SHORT).show()
            return
        }
        if (!HostUrlPolicy.sameOrigin(url, expectedOrigin)) {
            // Cross-origin downloads leave the app: no app cookies are attached by us.
            openInBrowser(uri)
            Toast.makeText(this, getString(R.string.session_toast_cross_origin_download), Toast.LENGTH_SHORT).show()
            return
        }
        val fileName = safeFileName(URLUtil.guessFileName(url, contentDisposition, mimetype))
        val cleanUri = uri.buildUpon().fragment(null).build()
        val request = DownloadManager.Request(cleanUri)
            .setMimeType(mimetype)
            .setTitle(fileName)
            .setDescription(getString(R.string.session_download_description))
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, fileName)
            .setAllowedOverMetered(true)
            .setAllowedOverRoaming(false)
        if (!userAgent.isNullOrBlank()) request.addRequestHeader("User-Agent", userAgent)
        val cookie = CookieManager.getInstance().getCookie(url)
        if (!cookie.isNullOrBlank()) request.addRequestHeader("Cookie", cookie)
        try {
            val manager = getSystemService(DOWNLOAD_SERVICE) as DownloadManager
            manager.enqueue(request)
            Toast.makeText(this, getString(R.string.session_toast_download_started, fileName), Toast.LENGTH_SHORT).show()
        } catch (_: Exception) {
            Toast.makeText(this, getString(R.string.session_toast_download_failed), Toast.LENGTH_SHORT).show()
        }
    }

    private fun safeFileName(raw: String): String {
        val cleaned = buildString {
            for (c in raw) {
                val unsafe = c == '\\' || c == '/' || c == ':' || c == '*' || c == '?' || c == '"' || c == '<' || c == '>' || c == '|' || c.isISOControl()
                append(if (unsafe) '_' else c)
            }
        }.trim().trim('.').take(120)
        return cleaned.ifEmpty { "download.bin" }
    }

    private fun openExternalScheme(uri: Uri) {
        val scheme = uri.scheme?.lowercase(Locale.ROOT)
        if (scheme !in SAFE_EXTERNAL_SCHEMES) return
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, getString(R.string.session_toast_no_app_found), Toast.LENGTH_SHORT).show()
        } catch (_: SecurityException) {
            Toast.makeText(this, getString(R.string.session_toast_external_app_blocked), Toast.LENGTH_SHORT).show()
        }
    }

    private fun openInBrowser(uri: Uri) {
        val scheme = uri.scheme?.lowercase(Locale.ROOT)
        if (scheme != "http" && scheme != "https") return
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, getString(R.string.session_toast_no_browser), Toast.LENGTH_SHORT).show()
        } catch (_: SecurityException) {
            Toast.makeText(this, getString(R.string.session_toast_browser_blocked), Toast.LENGTH_SHORT).show()
        }
    }

    private fun openPreview(url: String): Boolean = startPreview(url, expectedOrigin)

    /** Called by the bridge on the main thread after origin/path validation, or by popup routing. */
    fun startPreview(url: String, origin: String): Boolean {
        if (origin != expectedOrigin) return false
        if (!HostUrlPolicy.isWorkspacePreviewUrl(url, expectedOrigin)) return false
        return try {
            startActivity(
                Intent(this, PreviewActivity::class.java)
                    .putExtra(PreviewActivity.EXTRA_PREVIEW_URL, url)
                    .putExtra(PreviewActivity.EXTRA_EXPECTED_ORIGIN, expectedOrigin),
            )
            true
        } catch (_: Exception) {
            false
        }
    }

    /** Called by the bridge (main thread) or local back/error UI. */
    fun returnToHostList(clearTask: Boolean) {
        val intent = Intent(this, HostListActivity::class.java)
            .putExtra(HostListActivity.EXTRA_SKIP_AUTO_CONNECT, true)
        if (clearTask) {
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        } else {
            intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        }
        try {
            startActivity(intent)
        } catch (_: Exception) {
            // Still finish so the user is never trapped on the error overlay.
        }
        finish()
    }

    /** Called by the bridge on the main thread only. */
    fun applyKeepScreenOn(enabled: Boolean): Boolean {
        if (enabled) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
        return true
    }

    private fun showPageError(message: String) {
        pageError = message
    }

    private fun retryLoad() {
        pageError = null
        val wv = webView ?: return
        val current = wv.url
        if (current != null) wv.reload() else initialUrl?.let { wv.loadUrl(it) }
    }

    private fun handleLanding(url: String?) {
        if (url == null || !HostUrlPolicy.sameOrigin(url, expectedOrigin)) return
        val path = Uri.parse(url).path ?: return
        if (path != "/" && path != "/hosts") return
        val origin = expectedOrigin
        // Only persist a pairing card after the WebView actually lands on the paired host.
        registerHost(origin)
        CookieManager.getInstance().flush()
        val now = SystemClock.elapsedRealtime()
        synchronized(landingLock) {
            if (lastDiscoveryAt != 0L && now - lastDiscoveryAt < DISCOVERY_THROTTLE_MS) return
            lastDiscoveryAt = now
        }
        val appContext = applicationContext
        Thread({
            try {
                DiscoveryClient(HostStore(appContext)).discover(origin)
            } catch (_: Exception) {
                // Discovery is best-effort and silently degrades.
            }
        }, "dsh-discovery").start()
    }

    private fun deliverFileChooserResult(resultCode: Int, data: Intent?) {
        val callback = pendingFileCallback ?: return
        pendingFileCallback = null
        if (resultCode != RESULT_OK || data == null) {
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

    override fun onPause() {
        NotificationMonitorService.setAppVisible(false)
        super.onPause()
        CookieManager.getInstance().flush()
        webView?.onPause()
    }

    override fun onResume() {
        super.onResume()
        webView?.onResume()
        NotificationMonitorService.setAppVisible(true)
        if (::store.isInitialized) {
            val prefs = NotificationPrefs(applicationContext)
            if (prefs.getEnabled() && NotificationMonitorService.hasNotificationPermission(this)) {
                NotificationMonitorService.start(this)
            }
        }
        refreshBackgroundNotifyUi()
    }

    override fun onDestroy() {
        pendingFileCallback?.onReceiveValue(null)
        pendingFileCallback = null
        popupWebView?.let { dismissPopup(it) }
        webView?.let { wv ->
            wv.removeJavascriptInterface(BRIDGE_NAME)
            wv.stopLoading()
            wv.destroy()
        }
        webView = null
        super.onDestroy()
    }

    companion object {
        const val EXTRA_PAIRING_URL = "pairing_url"
        const val EXTRA_ORIGIN = "origin"
        private const val BRIDGE_NAME = "dshCarryNative"
        private const val DISCOVERY_THROTTLE_MS = 3000L
        private val SAFE_EXTERNAL_SCHEMES = setOf("tel", "mailto", "sms", "geo")

        /** Pure ES5 polyfills for older System WebView builds (e.g. Chromium 113 on Android 8+ images). */
        private val COMPAT_SCRIPT = """
            (function () {
              'use strict';
              if (typeof Promise !== 'undefined' && typeof Promise.withResolvers !== 'function') {
                Object.defineProperty(Promise, 'withResolvers', {
                  configurable: true,
                  writable: true,
                  value: function withResolvers() {
                    var resolve;
                    var reject;
                    var promise = new Promise(function (res, rej) {
                      resolve = res;
                      reject = rej;
                    });
                    return { promise: promise, resolve: resolve, reject: reject };
                  }
                });
              }
              if (typeof AbortSignal === 'undefined' || typeof AbortController === 'undefined') return;
              if (typeof AbortSignal.any === 'function') return;

              Object.defineProperty(AbortSignal, 'any', {
                configurable: true,
                writable: true,
                value: function any(signals) {
                  var list = [];
                  if (signals && typeof signals !== 'string' && typeof Symbol !== 'undefined' && Symbol.iterator && typeof signals[Symbol.iterator] === 'function') {
                    var iterator = signals[Symbol.iterator]();
                    var step;
                    while (!(step = iterator.next()).done) {
                      list.push(step.value);
                    }
                  } else {
                    list = Array.prototype.slice.call(signals);
                  }

                  var controller = new AbortController();
                  var entries = [];

                  function cleanup() {
                    for (var i = 0; i < entries.length; i++) {
                      try {
                        entries[i].signal.removeEventListener('abort', entries[i].listener);
                      } catch (e) {
                        // Ignore listener cleanup failures.
                      }
                    }
                    entries = [];
                  }

                  function abortFrom(signal) {
                    if (controller.signal.aborted) return;
                    cleanup();
                    var reason = signal.reason;
                    if (reason === undefined) {
                      try {
                        reason = new DOMException('The operation was aborted.', 'AbortError');
                      } catch (e) {
                        reason = new Error('The operation was aborted.');
                      }
                    }
                    controller.abort(reason);
                  }

                  for (var i = 0; i < list.length; i++) {
                    var signal = list[i];
                    if (!signal || typeof signal.aborted !== 'boolean' || typeof signal.addEventListener !== 'function') {
                      cleanup();
                      throw new TypeError('AbortSignal.any requires AbortSignal instances');
                    }
                  }
                  for (var j = 0; j < list.length; j++) {
                    if (list[j].aborted) {
                      abortFrom(list[j]);
                      return controller.signal;
                    }
                  }
                  for (var k = 0; k < list.length; k++) {
                    (function (sig) {
                      var listener = function () {
                        abortFrom(sig);
                      };
                      entries.push({ signal: sig, listener: listener });
                      sig.addEventListener('abort', listener);
                    })(list[k]);
                  }
                  return controller.signal;
                }
              });
            })();
        """.trimIndent()
    }
}

@Composable
internal fun ErrorOverlay(message: String, onRetry: (() -> Unit)?, onBack: () -> Unit) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background.copy(alpha = 0.97f))
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = {},
            ),
        contentAlignment = Alignment.Center,
    ) {
        Surface(
            shape = RoundedCornerShape(16.dp),
            color = MaterialTheme.colorScheme.surface,
            tonalElevation = 0.dp,
            shadowElevation = 0.dp,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
            modifier = Modifier.fillMaxWidth().padding(24.dp),
        ) {
            Column(
                modifier = Modifier.padding(24.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text(
                    stringResource(R.string.session_error_title),
                    style = MaterialTheme.typography.titleLarge,
                    fontWeight = FontWeight.Bold,
                )
                Spacer(Modifier.height(12.dp))
                Text(
                    message,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center,
                )
                Spacer(Modifier.height(20.dp))
                if (onRetry != null) {
                    Button(onClick = onRetry, modifier = Modifier.fillMaxWidth()) {
                        Text(stringResource(R.string.session_action_reload))
                    }
                    Spacer(Modifier.height(8.dp))
                }
                TextButton(
                    onClick = onBack,
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurfaceVariant),
                ) {
                    Text(stringResource(R.string.session_action_back_to_hosts))
                }
            }
        }
    }
}
