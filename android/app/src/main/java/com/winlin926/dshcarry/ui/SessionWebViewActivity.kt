package com.winlin926.dshcarry.ui

import android.Manifest
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.os.Environment
import android.view.WindowManager
import android.webkit.URLUtil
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
import com.winlin926.dshcarry.BuildConfig
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.data.HostStore
import com.winlin926.dshcarry.engine.BrowserEngineFactory
import com.winlin926.dshcarry.engine.CompatPreflight
import com.winlin926.dshcarry.engine.EngineSchemes
import com.winlin926.dshcarry.engine.SessionBrowserEngine
import com.winlin926.dshcarry.engine.SessionEngineHost
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.net.DiscoveryClient
import com.winlin926.dshcarry.net.HostUrlPolicy
import com.winlin926.dshcarry.notify.NotificationMonitorService
import com.winlin926.dshcarry.notify.NotificationPrefs
import org.json.JSONObject
import java.util.Locale

/** Main session container. Hosts either System WebView (`standard`) or GeckoView (`gecko`). */
class SessionWebViewActivity : ComponentActivity(), SessionEngineHost {
    private lateinit var store: HostStore
    override var expectedOrigin: String = ""
        private set
    private var initialUrlValue: String? = null
    override val initialUrl: String
        get() = initialUrlValue.orEmpty()
    override val appVersion: String
        get() = BuildConfig.VERSION_NAME

    private var invalidLaunchMessage: String? = null
    private var compatPreflight = CompatPreflight()
    private var compatibilityBlocked by mutableStateOf(false)
    private var compatibilityMessage by mutableStateOf<String?>(null)
    private var engine: SessionBrowserEngine? = null
    private var pageError by mutableStateOf<String?>(null)
    private var lastDiscoveryAt: Long = 0L
    private val mainHandler = Handler(Looper.getMainLooper())
    private val landingLock = Any()
    private var pendingBackgroundNotifyEnable = false
    private var pendingTargetOrigin: String? = null
    private var pendingTargetName: String? = null

    private val fileChooserLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        engine?.deliverFileChooserResult(result.resultCode, result.data)
    }
    private val notificationPermissionLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        onNotificationPermissionResult(granted)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        store = HostStore(applicationContext)
        parseLaunchIntent(intent)
        prepareEngineCompatibility()
        if (BuildConfig.DEBUG) {
            BrowserEngineFactory.enableDebugInspection()
        }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val active = engine
                if (active != null && active.hasPopup()) {
                    active.dismissPopup()
                    return
                }
                if (active != null && active.canGoBack()) {
                    active.goBack()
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
                    if (compatibilityBlocked) {
                        ErrorOverlay(
                            title = stringResource(R.string.webview_too_old_title),
                            message = compatibilityMessage ?: stringResource(R.string.webview_too_old_message, ""),
                            onRetry = { initialUrlValue?.let { openInBrowser(Uri.parse(it)) } },
                            retryLabel = stringResource(R.string.webview_too_old_open_browser),
                            onSecondary = { openWebViewUpdate() },
                            secondaryLabel = stringResource(R.string.webview_too_old_update),
                            onBack = { returnToHostList(clearTask = false) },
                        )
                    } else if (expectedOrigin.isNotEmpty() && initialUrlValue != null) {
                        AndroidView(
                            factory = {
                                val created = BrowserEngineFactory.createSessionEngine(
                                    activity = this@SessionWebViewActivity,
                                    host = this@SessionWebViewActivity,
                                    backgroundColor = pageBackground.toArgb(),
                                    initialPreflight = compatPreflight,
                                )
                                engine = created
                                created.loadInitial()
                                created.view
                            },
                            update = {
                                engine?.let { active ->
                                    active.setBackgroundColor(pageBackground.toArgb())
                                    active.ensureLayoutParams()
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
        initialUrlValue = null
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
                    initialUrlValue = link.url
                }
            }
            !originRaw.isNullOrBlank() -> {
                val origin = HostUrlPolicy.normalizeHostOrigin(originRaw)
                if (origin == null) {
                    invalidLaunchMessage = getString(R.string.session_error_invalid_origin)
                } else {
                    expectedOrigin = origin
                    initialUrlValue = "$origin/"
                    registerHost(origin)
                }
            }
            else -> invalidLaunchMessage = getString(R.string.session_error_missing_address)
        }
    }

    private fun prepareEngineCompatibility() {
        if (expectedOrigin.isEmpty() || initialUrlValue == null) return
        val decision = BrowserEngineFactory.prepareCompatibility(this)
        compatPreflight = decision
        if (decision.mustBlock) {
            blockForOldWebView(decision.chromeMajor)
        }
    }

    private fun blockForOldWebView(chromeMajor: Int?) {
        compatibilityBlocked = true
        val version = chromeMajor?.let { "Chrome $it" } ?: getString(R.string.webview_too_old_unknown_version)
        compatibilityMessage = getString(R.string.webview_too_old_message, version)
    }

    private fun openWebViewUpdate() {
        val packageId = "com.google.android.webview"
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$packageId")))
        } catch (_: ActivityNotFoundException) {
            openInBrowser(Uri.parse("https://play.google.com/store/apps/details?id=$packageId"))
        } catch (_: SecurityException) {
            openInBrowser(Uri.parse("https://play.google.com/store/apps/details?id=$packageId"))
        }
    }

    private fun registerHost(origin: String) {
        val host = Uri.parse(origin).host ?: origin
        val kind = if (HostUrlPolicy.isPrivateOrLoopbackHost(host)) HostRecord.KIND_LAN else HostRecord.KIND_GATEWAY
        store.upsertOrigin(origin, defaultName = host, defaultKind = kind)
    }

    /** Called by the native bridge on the main thread after its origin check. */
    override fun getBackgroundNotifyStateJson(): String {
        val prefs = NotificationPrefs(applicationContext)
        return JSONObject()
            .put("enabled", prefs.getEnabled())
            .put("permissionGranted", NotificationMonitorService.hasNotificationPermission(this))
            .toString()
    }

    /** Called by DshCarryNativeBridge on the main thread after its origin check. */
    fun setBackgroundNotifyEnabledFromBridge(enabled: Boolean): Boolean = setBackgroundNotifyEnabled(enabled)

    /** Called by the engine native bridge on the main thread after its origin check. */
    override fun setBackgroundNotifyEnabled(enabled: Boolean): Boolean {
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
        engine?.notifyStateChanged()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val previousOrigin = expectedOrigin
        val previousUrl = initialUrlValue
        setIntent(intent)
        parseLaunchIntent(intent)
        if (expectedOrigin != previousOrigin || initialUrlValue != previousUrl) {
            pageError = null
            recreate()
        }
    }

    override fun onPageError(message: String) {
        mainHandler.post { pageError = message }
    }

    override fun onSslError() {
        mainHandler.post { pageError = getString(R.string.session_error_ssl) }
    }

    override fun onLanding(url: String) {
        handleLanding(url)
    }

    override fun onCompatibilityBlocked(chromeMajor: Int?) {
        mainHandler.post {
            blockForOldWebView(chromeMajor)
        }
    }

    override fun openExternalUrl(uri: Uri) {
        openInBrowser(uri)
    }

    override fun openExternalScheme(uri: Uri) {
        val scheme = uri.scheme?.lowercase(Locale.ROOT)
        if (scheme !in EngineSchemes.SAFE_EXTERNAL_SCHEMES) return
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, getString(R.string.session_toast_no_app_found), Toast.LENGTH_SHORT).show()
        } catch (_: SecurityException) {
            Toast.makeText(this, getString(R.string.session_toast_external_app_blocked), Toast.LENGTH_SHORT).show()
        }
    }

    override fun launchFileChooser(intent: Intent): Boolean = try {
        fileChooserLauncher.launch(intent)
        true
    } catch (_: Exception) {
        false
    }

    override fun handleDownload(url: String, userAgent: String?, contentDisposition: String?, mimetype: String?) {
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
        val appContext = applicationContext
        val description = getString(R.string.session_download_description)
        // Fetch engine cookies off the main thread (GeckoView reads HttpOnly cookies via WebExtension).
        Thread({
            val cookie = BrowserEngineFactory.cookieStore(appContext).getCookieHeader(url)
            mainHandler.post {
                if (isDestroyed || isFinishing) return@post
                val request = DownloadManager.Request(cleanUri)
                    .setMimeType(mimetype)
                    .setTitle(fileName)
                    .setDescription(description)
                    .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    .setDestinationInExternalFilesDir(appContext, Environment.DIRECTORY_DOWNLOADS, fileName)
                    .setAllowedOverMetered(true)
                    .setAllowedOverRoaming(false)
                if (!userAgent.isNullOrBlank()) request.addRequestHeader("User-Agent", userAgent)
                if (!cookie.isNullOrBlank()) request.addRequestHeader("Cookie", cookie)
                try {
                    val manager = getSystemService(DOWNLOAD_SERVICE) as DownloadManager
                    manager.enqueue(request)
                    Toast.makeText(this, getString(R.string.session_toast_download_started, fileName), Toast.LENGTH_SHORT).show()
                } catch (_: Exception) {
                    Toast.makeText(this, getString(R.string.session_toast_download_failed), Toast.LENGTH_SHORT).show()
                }
            }
        }, "dsh-download").apply { isDaemon = true }.start()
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

    override fun openPreview(url: String): Boolean = startPreview(url, expectedOrigin)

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
    override fun returnToHostList(clearTask: Boolean) {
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
    override fun applyKeepScreenOn(enabled: Boolean): Boolean {
        if (enabled) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
        return true
    }

    private fun retryLoad() {
        pageError = null
        engine?.reloadOrLoadInitial()
    }

    private fun handleLanding(url: String?) {
        if (url == null || !HostUrlPolicy.sameOrigin(url, expectedOrigin)) return
        val path = Uri.parse(url).path ?: return
        if (path != "/" && path != "/hosts") return
        val origin = expectedOrigin
        // Only persist a pairing card after the session actually lands on the paired host.
        registerHost(origin)
        BrowserEngineFactory.cookieStore(applicationContext).flush()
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

    override fun onPause() {
        NotificationMonitorService.setAppVisible(false)
        super.onPause()
        BrowserEngineFactory.cookieStore(applicationContext).flush()
        engine?.onPause()
    }

    override fun onResume() {
        super.onResume()
        engine?.onResume()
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
        engine?.destroy()
        engine = null
        super.onDestroy()
    }

    companion object {
        const val EXTRA_PAIRING_URL = "pairing_url"
        const val EXTRA_ORIGIN = "origin"
        private const val DISCOVERY_THROTTLE_MS = 3000L
    }
}

@Composable
internal fun ErrorOverlay(
    message: String,
    onRetry: (() -> Unit)?,
    onBack: () -> Unit,
    title: String? = null,
    retryLabel: String? = null,
    onSecondary: (() -> Unit)? = null,
    secondaryLabel: String? = null,
) {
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
                    title ?: stringResource(R.string.session_error_title),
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
                        Text(retryLabel ?: stringResource(R.string.session_action_reload))
                    }
                    Spacer(Modifier.height(8.dp))
                }
                if (onSecondary != null && secondaryLabel != null) {
                    TextButton(
                        onClick = onSecondary,
                        colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.primary),
                    ) {
                        Text(secondaryLabel)
                    }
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
