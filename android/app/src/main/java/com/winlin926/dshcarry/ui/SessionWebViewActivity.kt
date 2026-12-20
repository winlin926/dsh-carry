package com.winlin926.dshcarry.ui

import android.Manifest
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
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
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.Crossfade
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.fadeOut
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.Image
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import com.winlin926.dshcarry.BuildConfig
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.data.HostStore
import com.winlin926.dshcarry.engine.BrowserEngineFactory
import com.winlin926.dshcarry.engine.BootStage
import com.winlin926.dshcarry.engine.EngineSchemes
import com.winlin926.dshcarry.engine.GeckoRuntimeHolder
import com.winlin926.dshcarry.engine.LaunchTiming
import com.winlin926.dshcarry.engine.SessionBootState
import com.winlin926.dshcarry.engine.SessionBrowserEngine
import com.winlin926.dshcarry.engine.SessionEngineHost
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.effectiveRoutes
import com.winlin926.dshcarry.net.DiscoveryClient
import com.winlin926.dshcarry.net.HostUrlPolicy
import com.winlin926.dshcarry.net.LanFastProbe
import com.winlin926.dshcarry.notify.NotificationMonitorService
import com.winlin926.dshcarry.notify.NotificationPrefs
import org.json.JSONObject
import java.net.URI
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.Locale
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/** Main session container backed by bundled GeckoView 150. */
private enum class SessionErrorKind { OFFLINE, SSL, PAIRING, GENERIC }

private data class SessionFailure(val kind: SessionErrorKind, val message: String? = null)

class SessionWebViewActivity : ComponentActivity(), SessionEngineHost {
    private lateinit var store: HostStore
    override var expectedOrigin: String = ""
        private set
    private var hostOrigin: String = ""
    private var initialUrlValue: String? = null
    override val initialUrl: String
        get() = initialUrlValue.orEmpty()
    override val appVersion: String
        get() = BuildConfig.VERSION_NAME

    private var invalidLaunchMessage: String? = null
    private var invalidLaunchKind: SessionErrorKind = SessionErrorKind.GENERIC
    private var engine: SessionBrowserEngine? = null
    private var pageError by mutableStateOf<SessionFailure?>(null)
    private var pageLoaded by mutableStateOf(false)
    private var currentPageUrl by mutableStateOf<String?>(null)
    private var bootState by mutableStateOf<SessionBootState?>(null)
    private var loadingShown by mutableStateOf(false)
    private var loadingFadeOut by mutableStateOf(false)
    private var launchStalled by mutableStateOf(false)
    private var launchSlow by mutableStateOf(false)
    private var launchAttempt by mutableStateOf(0)
    private var launchFirstRun by mutableStateOf(false)
    private var launchModeResolved = false
    private var loadingHomeTarget = false
    private var nonWorkspaceDocument = false
    private var lastExitHintAtMs: Long? = null
    private var lastDiscoveryAt: Long = 0L
    private val mainHandler = Handler(Looper.getMainLooper())
    private val landingLock = Any()
    private var pendingBackgroundNotifyEnable = false
    private var pendingTargetOrigin: String? = null
    private var pendingTargetName: String? = null
    private var lastTimedBootStage: BootStage? = null
    @Volatile private var lanProbeTarget: String? = null
    @Volatile private var lanProbeResult: String? = null
    @Volatile private var lanProbeLatch = CountDownLatch(1)
    private val lanProbeScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private val loadingTimeoutRunnable = Runnable {
        if (!isDestroyed && loadingShown && loadingHomeTarget) {
            // Never uncover the official loading DOM: keep the native mask and offer recovery,
            // even when an old host never reports any boot state.
            if (bootState == null) {
                launchStalled = true
                launchSlow = false
                cancelSlowHint()
                LaunchTiming.mark("launch_stalled", mapOf("reason" to "legacy_timeout"))
            } else {
                launchStalled = true
                launchSlow = false
                LaunchTiming.mark("launch_stalled", mapOf("reason" to "active_timeout"))
            }
        }
    }

    private val stallTimeoutRunnable = Runnable {
        if (!isDestroyed && loadingShown && loadingHomeTarget) {
            val stage = bootState?.stage
            if (stage != BootStage.READY && stage != BootStage.FAILED) {
                launchStalled = true
                launchSlow = false
                LaunchTiming.mark("launch_stalled", mapOf("reason" to "no_progress"))
            }
        }
    }

    private val slowHintRunnable = Runnable {
        if (!isDestroyed && loadingShown && loadingHomeTarget && !launchStalled) {
            val stage = bootState?.stage
            if (stage != BootStage.READY && stage != BootStage.FAILED) {
                launchSlow = true
                LaunchTiming.mark("launch_slow_hint")
            }
        }
    }

    private val fileChooserLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        engine?.deliverFileChooserResult(result.resultCode, result.data)
    }
    private val notificationPermissionLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        onNotificationPermissionResult(granted)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        syncSystemBarAppearance()
        store = HostStore(applicationContext)
        parseLaunchIntent(intent)
        LaunchTiming.beginSession(hostOrigin.ifEmpty { expectedOrigin })
        currentPageUrl = initialUrlValue
        if (BuildConfig.DEBUG) {
            BrowserEngineFactory.enableDebugInspection()
        }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                handleBackPressed()
            }
        })
        if (expectedOrigin.isNotEmpty() && initialUrlValue != null) {
            beginLoading(SessionPagePolicy.isWorkspaceHome(initialUrlValue, expectedOrigin))
            startLanEntryProbe()
        }
        setContent {
            DshCarryTheme {
                val pageBackground = dshPageBackground()
                val chinese = SessionLoadingCopy.isChinese(LocalConfiguration.current.locales[0].language)
                val validLaunch = expectedOrigin.isNotEmpty() && initialUrlValue != null
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(pageBackground),
                ) {
                    // Draw the native launch experience first; create GeckoView on the following
                    // frame so the system splash hands off to the Compose hero without a blank frame.
                    var attachEngine by remember { mutableStateOf(false) }
                    LaunchedEffect(Unit) {
                        withFrameNanos { }
                        LaunchTiming.mark("compose_first_frame")
                        // Next frame after the splash is presented: warm Gecko without waiting for an
                        // indeterminate Application idle slot, and without delaying the first frame.
                        withFrameNanos { }
                        LaunchTiming.mark("gecko_init_trigger")
                        attachEngine = true
                    }
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .statusBarsPadding()
                            .navigationBarsPadding()
                            .imePadding(),
                    ) {
                        if (validLaunch && attachEngine) {
                            AndroidView(
                                factory = {
                                    val created = BrowserEngineFactory.createSessionEngine(
                                        activity = this@SessionWebViewActivity,
                                        host = this@SessionWebViewActivity,
                                        backgroundColor = pageBackground.toArgb(),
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
                            pageError?.let { failure ->
                                SessionFailureOverlay(
                                    failure = failure,
                                    expectedOrigin = expectedOrigin,
                                    onRetry = { retryLoad() },
                                    onBack = { returnToHostList(clearTask = false) },
                                )
                            }
                        } else if (!validLaunch) {
                            val pairingFailure = invalidLaunchKind == SessionErrorKind.PAIRING
                            ErrorOverlay(
                                message = if (pairingFailure) stringResource(R.string.session_error_pairing_message) else invalidLaunchMessage ?: stringResource(R.string.session_error_unable_to_open),
                                onRetry = null,
                                onBack = { returnToHostList(clearTask = false) },
                                title = if (pairingFailure) stringResource(R.string.session_error_pairing_title) else stringResource(R.string.session_error_title),
                                iconRes = if (pairingFailure) R.drawable.ic_link_off else null,
                                tone = if (pairingFailure) ErrorOverlayTone.WARN else ErrorOverlayTone.ERROR,
                            )
                        }
                    }
                    if (validLaunch && loadingHomeTarget) {
                        AnimatedVisibility(
                            visible = loadingShown,
                            enter = EnterTransition.None,
                            exit = if (loadingFadeOut) {
                                fadeOut(tween(SessionLoadingPolicy.READY_FADE_MS))
                            } else {
                                ExitTransition.None
                            },
                            modifier = Modifier.fillMaxSize(),
                        ) {
                            key(launchAttempt) {
                                SessionLaunchExperience(
                                    firstRun = launchFirstRun,
                                    chinese = chinese,
                                    bootState = bootState,
                                    stalled = launchStalled,
                                    slow = launchSlow,
                                    hosts = store.getAll(),
                                    currentOrigin = hostOrigin.ifEmpty { expectedOrigin },
                                    onRetry = { retryLoad() },
                                    onSelectHost = { host -> switchToHost(host) },
                                    onOpenHostList = { returnToHostList(clearTask = false) },
                                    onTransitionStart = { LaunchTiming.mark("launch_transition_start") },
                                    onFinished = { hideLoadingImmediately() },
                                    modifier = Modifier.fillMaxSize(),
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    private fun parseLaunchIntent(intent: Intent?) {
        expectedOrigin = ""
        hostOrigin = ""
        initialUrlValue = null
        invalidLaunchMessage = null
        invalidLaunchKind = SessionErrorKind.GENERIC
        pageLoaded = false
        val pairingRaw = intent?.getStringExtra(EXTRA_PAIRING_URL)
        val originRaw = intent?.getStringExtra(EXTRA_ORIGIN)
        when {
            !pairingRaw.isNullOrBlank() -> {
                val link = HostUrlPolicy.parsePairingUrl(pairingRaw)
                if (link == null) {
                    invalidLaunchMessage = getString(R.string.session_error_invalid_pairing)
                    invalidLaunchKind = SessionErrorKind.PAIRING
                } else {
                    expectedOrigin = link.origin
                    hostOrigin = link.origin
                    initialUrlValue = link.url
                }
            }
            !originRaw.isNullOrBlank() -> {
                val origin = HostUrlPolicy.normalizeHostOrigin(originRaw)
                if (origin == null) {
                    invalidLaunchMessage = getString(R.string.session_error_invalid_origin)
                } else {
                    expectedOrigin = origin
                    hostOrigin = origin
                    initialUrlValue = "$origin/"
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

    private fun rememberedLanOriginForFastEntry(): String? {
        val canonical = hostOrigin.ifEmpty { expectedOrigin }
        if (!loadingHomeTarget || canonical.isEmpty()) return null
        val record = store.findByOrigin(canonical)
            ?: store.getAll().firstOrNull { item -> item.effectiveRoutes().any { it.origin == canonical } }
        return LanEntryPolicy.select(
            record = record,
            currentOrigin = canonical,
            networkType = LaunchTiming.detectNetworkType(applicationContext),
            pairingLaunch = intent?.getStringExtra(EXTRA_PAIRING_URL)?.isNotBlank() == true,
        )
    }

    private fun startLanEntryProbe() {
        val target = rememberedLanOriginForFastEntry()
        lanProbeTarget = target
        lanProbeResult = null
        val latch = CountDownLatch(1)
        lanProbeLatch = latch
        if (target == null) {
            latch.countDown()
            return
        }
        LaunchTiming.mark("lan_probe_start", mapOf("origin" to target))
        lanProbeScope.launch { runLanProbe(target, latch) }
    }

    private suspend fun runLanProbe(lanTarget: String, latch: CountDownLatch): Boolean {
        val started = SystemClock.uptimeMillis()
        val result = LanFastProbe.probe(lanTarget, SessionLaunchPolicy.LAN_PROBE_TIMEOUT_MS)
        val elapsed = SystemClock.uptimeMillis() - started
        val online = result.online
        if (online) {
            lanProbeResult = lanTarget
            LaunchTiming.mark(
                "lan_probe_ok",
                mapOf("origin" to lanTarget, "latencyMs" to result.latencyMs, "elapsedMs" to elapsed),
            )
        } else {
            lanProbeResult = null
            LaunchTiming.mark(
                "lan_probe_failed",
                mapOf("origin" to lanTarget, "elapsedMs" to elapsed, "outcome" to result.outcome.name),
            )
        }
        latch.countDown()
        return online
    }

    override val lanEntryTarget: String? get() = lanProbeTarget

    override fun awaitLanEntry(timeoutMs: Long): String? {
        if (lanProbeTarget == null) return null
        val latch = lanProbeLatch
        return try {
            latch.await(timeoutMs.coerceAtLeast(1L), TimeUnit.MILLISECONDS)
            lanProbeResult
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
            null
        }
    }

    override fun useLanEntry(origin: String) {
        val normalized = HostUrlPolicy.normalizeHostOrigin(origin) ?: return
        if (normalized == expectedOrigin) return
        expectedOrigin = normalized
        initialUrlValue = "$normalized/"
        LaunchTiming.mark("lan_entry_selected", mapOf("origin" to normalized, "hostOrigin" to hostOrigin))
        GeckoRuntimeHolder.trackOriginCookies(normalized)
    }

    private fun useCanonicalOrigin(origin: String) {
        val normalized = HostUrlPolicy.normalizeHostOrigin(origin) ?: return
        expectedOrigin = normalized
        initialUrlValue = "$normalized/"
        LaunchTiming.mark("canonical_entry_selected", mapOf("origin" to normalized))
        GeckoRuntimeHolder.trackOriginCookies(normalized)
    }

    /** Called by the native bridge on the main thread after its origin check. */
    override fun getBackgroundNotifyStateJson(): String {
        val prefs = NotificationPrefs(applicationContext)
        return JSONObject()
            .put("enabled", prefs.getEnabled())
            .put("permissionGranted", NotificationMonitorService.hasNotificationPermission(this))
            .toString()
    }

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
        val origin = HostUrlPolicy.normalizeHostOrigin(hostOrigin.ifEmpty { expectedOrigin }) ?: return false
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
            val origin = pendingTargetOrigin ?: hostOrigin.ifEmpty { expectedOrigin }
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
        val previousPageLoaded = pageLoaded
        setIntent(intent)
        parseLaunchIntent(intent)
        if (expectedOrigin != previousOrigin || initialUrlValue != previousUrl) {
            pageError = null
            pageLoaded = false
            recreate()
        } else {
            // singleTop re-delivers the same target while the session is alive: keep its page state.
            pageLoaded = previousPageLoaded
        }
    }

    override fun onPageError(message: String) {
        mainHandler.post {
            pageLoaded = false
            bootState = null
            hideLoadingImmediately()
            pageError = SessionFailure(SessionErrorKind.OFFLINE, message)
        }
    }

    override fun onSslError() {
        mainHandler.post {
            pageLoaded = false
            bootState = null
            hideLoadingImmediately()
            pageError = SessionFailure(SessionErrorKind.SSL)
        }
    }

    override fun onPageStarted(url: String) {
        mainHandler.post {
            val continuingLaunch = loadingShown && loadingHomeTarget && bootState == null
            pageError = null
            pageLoaded = false
            currentPageUrl = url
            bootState = null
            nonWorkspaceDocument = false
            val home = SessionPagePolicy.isWorkspaceHome(url, expectedOrigin)
            if (continuingLaunch && home) {
                launchStalled = false
                launchSlow = false
                scheduleLoadingTimeout()
                scheduleStallTimeout()
                scheduleSlowHint()
            } else {
                beginLoading(home)
            }
        }
    }

    override fun onPageFinished(success: Boolean) {
        mainHandler.post {
            if (success) {
                pageLoaded = true
                val home = loadingHomeTarget && !nonWorkspaceDocument &&
                    SessionPagePolicy.isWorkspaceHome(currentPageUrl ?: initialUrlValue, expectedOrigin)
                // Pairing, host list, 403 and every other non-workspace page reveal immediately.
                if (!home) hideLoadingImmediately()
            } else {
                pageLoaded = false
                hideLoadingImmediately()
                if (pageError == null) pageError = SessionFailure(SessionErrorKind.OFFLINE)
            }
        }
    }

    override fun onLanding(url: String) {
        if (HostUrlPolicy.isHttpUrl(url)) {
            currentPageUrl = url
        }
        handleLanding(url)
    }

    override fun onPageTitle(title: String?) {
        if (!SessionPagePolicy.isNonWorkspaceTitle(title)) return
        mainHandler.post {
            nonWorkspaceDocument = true
            if (pageLoaded) hideLoadingImmediately()
        }
    }

    override fun onBootState(state: SessionBootState) {
        mainHandler.post {
            if (!loadingShown || !loadingHomeTarget || pageError != null) return@post
            if (bootState?.stage == BootStage.FAILED && state.stage != BootStage.READY) return@post
            if (lastTimedBootStage != state.stage) {
                lastTimedBootStage = state.stage
                LaunchTiming.mark(
                    "boot_state_${state.stage.wireName}",
                    mapOf(
                        "progress" to state.progress,
                        "done" to state.done,
                        "total" to state.total,
                        "label" to state.label,
                    ),
                )
            }
            bootState = state
            when (state.stage) {
                BootStage.READY -> {
                    launchStalled = false
                    launchSlow = false
                    cancelLoadingTimeout()
                    cancelStallTimeout()
                    cancelSlowHint()
                }
                BootStage.FAILED -> {
                    launchStalled = true
                    launchSlow = false
                    cancelLoadingTimeout()
                    cancelStallTimeout()
                    cancelSlowHint()
                }
                else -> {
                    launchStalled = false
                    launchSlow = false
                    scheduleLoadingTimeout(SessionLoadingPolicy.ACTIVE_BOOT_TIMEOUT_MS)
                    scheduleStallTimeout()
                    scheduleSlowHint()
                }
            }
        }
    }

    override fun onLaunchTiming(json: String) {
        val payload = runCatching { JSONObject(json) }.getOrNull() ?: return
        val event = payload.optString("event")
        if (!event.matches(Regex("[a-z0-9_]{1,40}"))) return
        val fields = mutableMapOf<String, Any?>()
        val keys = payload.keys()
        while (keys.hasNext()) {
            val key = keys.next()
            if (key == "event" || key.length > 40) continue
            val value = payload.opt(key)
            if (value == null || value == JSONObject.NULL) continue
            if (value is String) fields[key] = value.take(200)
            else if (value is Number || value is Boolean) fields[key] = value
        }
        LaunchTiming.mark("web_$event", fields)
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
        // Router-launched sessions have no HostListActivity below them; CLEAR_TOP then starts a fresh
        // list in this task, while sessions opened from the list return to the existing instance.
        val hostListBelow = !isTaskRoot
        LaunchTiming.mark("return_to_hosts", mapOf("hostListBelow" to hostListBelow, "clearTask" to clearTask))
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
        pageLoaded = false
        bootState = null
        launchStalled = false
        launchSlow = false
        lastTimedBootStage = null
        LaunchTiming.mark("launch_retry")
        val pairingLaunch = intent?.getStringExtra(EXTRA_PAIRING_URL)?.isNotBlank() == true
        if (pairingLaunch) {
            val target = currentPageUrl ?: initialUrlValue
            beginLoading(SessionPagePolicy.isWorkspaceHome(target, expectedOrigin))
            engine?.reloadOrLoadInitial()
            return
        }
        val canonical = hostOrigin.ifEmpty { expectedOrigin }
        beginLoading(true)
        if (canonical.isEmpty()) {
            engine?.reloadOrLoadInitial()
            return
        }
        val lanTarget = rememberedLanOriginForFastEntry()
        if (lanTarget == null) {
            loadRetryOrigin(canonical)
            return
        }
        val latch = CountDownLatch(1)
        lanProbeLatch = latch
        lanProbeTarget = lanTarget
        lanProbeResult = null
        LaunchTiming.mark("lan_probe_start", mapOf("origin" to lanTarget, "retry" to true))
        lanProbeScope.launch {
            val online = runLanProbe(lanTarget, latch)
            var copied = false
            if (online) {
                val started = SystemClock.uptimeMillis()
                copied = GeckoRuntimeHolder.mirrorCookie(canonical, lanTarget, 650L)
                LaunchTiming.mark(
                    "retry_lan_cookie_mirror",
                    mapOf("ok" to copied, "elapsedMs" to (SystemClock.uptimeMillis() - started)),
                )
            }
            mainHandler.post {
                if (isDestroyed || isFinishing) return@post
                val useLan = online && copied
                val origin = if (useLan) lanTarget else canonical
                if (useLan) useLanEntry(lanTarget) else useCanonicalOrigin(canonical)
                currentPageUrl = initialUrlValue
                LaunchTiming.mark(
                    "retry_load",
                    mapOf("target" to if (useLan) "lan" else "upstream", "origin" to origin),
                )
                engine?.loadUrl(initialUrlValue ?: "$origin/")
            }
        }
    }

    private fun loadRetryOrigin(origin: String) {
        useCanonicalOrigin(origin)
        currentPageUrl = initialUrlValue
        LaunchTiming.mark("retry_load", mapOf("target" to "upstream", "origin" to origin))
        engine?.loadUrl(initialUrlValue ?: "$origin/")
    }

    private fun switchToHost(host: HostRecord) {
        if (host.origin == hostOrigin || host.origin == expectedOrigin) {
            retryLoad()
            return
        }
        try {
            startActivity(
                Intent(this, SessionWebViewActivity::class.java)
                    .putExtra(EXTRA_ORIGIN, host.origin),
            )
            overridePendingTransition(0, 0)
            finish()
        } catch (_: Exception) {
            returnToHostList(clearTask = false)
        }
    }

    private fun handleBackPressed() {
        val active = engine
        val now = SystemClock.elapsedRealtime()
        val hasError = pageError != null || bootState?.stage == BootStage.FAILED
        val invalidLaunch = expectedOrigin.isEmpty() || initialUrlValue == null
        val pairingPage = SessionPagePolicy.isPairingPage(currentPageUrl ?: initialUrlValue, expectedOrigin)
        val action = SessionBackPolicy.decide(
            hasPopup = active?.hasPopup() == true,
            canGoBack = active?.canGoBack() == true,
            hasErrorOverlay = hasError,
            isPairingPage = pairingPage,
            invalidLaunch = invalidLaunch,
            lastHintAtMs = lastExitHintAtMs,
            nowMs = now,
            hasHostListInBackStack = !isTaskRoot,
        )
        when (action) {
            SessionBackAction.DISMISS_POPUP -> {
                lastExitHintAtMs = null
                active?.dismissPopup()
            }
            SessionBackAction.WEB_BACK -> {
                lastExitHintAtMs = null
                active?.goBack()
            }
            SessionBackAction.RETURN_TO_HOSTS -> {
                lastExitHintAtMs = null
                returnToHostList(clearTask = false)
            }
            SessionBackAction.SHOW_EXIT_HINT -> {
                lastExitHintAtMs = now
                Toast.makeText(this, SessionLoadingCopy.exitHint(chineseLocale()), Toast.LENGTH_SHORT).show()
            }
            SessionBackAction.MOVE_TO_BACKGROUND -> {
                lastExitHintAtMs = null
                moveTaskToBack(true)
            }
        }
    }

    private fun beginLoading(homeTarget: Boolean, restartExperience: Boolean = true) {
        cancelLoadingTimeout()
        cancelStallTimeout()
        cancelSlowHint()
        loadingHomeTarget = homeTarget
        loadingFadeOut = false
        loadingShown = true
        launchStalled = false
        launchSlow = false
        if (restartExperience) {
            launchAttempt += 1
            if (homeTarget) resolveLaunchMode()
        }
        if (homeTarget) {
            scheduleLoadingTimeout()
            scheduleStallTimeout()
            scheduleSlowHint()
        }
    }

    private fun resolveLaunchMode() {
        if (launchModeResolved) return
        launchModeResolved = true
        val prefs = getSharedPreferences(LAUNCH_PREFS, MODE_PRIVATE)
        launchFirstRun = !prefs.getBoolean(KEY_WELCOME_SEEN, false)
        prefs.edit().putBoolean(KEY_WELCOME_SEEN, true).apply()
    }

    private fun scheduleLoadingTimeout(delayMs: Long = SessionLoadingPolicy.TIMEOUT_MS) {
        mainHandler.removeCallbacks(loadingTimeoutRunnable)
        mainHandler.postDelayed(loadingTimeoutRunnable, delayMs)
    }

    private fun cancelLoadingTimeout() {
        mainHandler.removeCallbacks(loadingTimeoutRunnable)
    }

    private fun scheduleStallTimeout() {
        mainHandler.removeCallbacks(stallTimeoutRunnable)
        mainHandler.postDelayed(stallTimeoutRunnable, SessionLaunchPolicy.STALL_TIMEOUT_MS)
    }

    private fun cancelStallTimeout() {
        mainHandler.removeCallbacks(stallTimeoutRunnable)
    }

    private fun scheduleSlowHint() {
        mainHandler.removeCallbacks(slowHintRunnable)
        mainHandler.postDelayed(slowHintRunnable, SessionLaunchPolicy.SLOW_HINT_MS)
    }

    private fun cancelSlowHint() {
        mainHandler.removeCallbacks(slowHintRunnable)
    }

    private fun fadeOutLoading() {
        cancelLoadingTimeout()
        cancelStallTimeout()
        cancelSlowHint()
        if (!loadingShown) return
        loadingFadeOut = true
        loadingShown = false
    }

    private fun hideLoadingImmediately() {
        val wasHomeOverlay = loadingShown && loadingHomeTarget
        cancelLoadingTimeout()
        cancelStallTimeout()
        cancelSlowHint()
        loadingFadeOut = false
        loadingShown = false
        if (wasHomeOverlay) LaunchTiming.mark("launch_overlay_hidden")
    }

    private fun chineseLocale(): Boolean =
        SessionLoadingCopy.isChinese(resources.configuration.locales[0].language)

    private fun syncSystemBarAppearance() {
        val night = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = !night
            isAppearanceLightNavigationBars = !night
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        val night = (newConfig.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = !night
            isAppearanceLightNavigationBars = !night
        }
    }

    private fun handleLanding(url: String?) {
        if (url == null || !HostUrlPolicy.sameOrigin(url, expectedOrigin)) return
        val path = Uri.parse(url).path ?: return
        if (path != "/" && path != "/hosts") return
        val origin = hostOrigin.ifEmpty { expectedOrigin }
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
        syncSystemBarAppearance()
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
        mainHandler.removeCallbacks(loadingTimeoutRunnable)
        lanProbeScope.cancel()
        engine?.destroy()
        engine = null
        super.onDestroy()
    }

    companion object {
        const val EXTRA_PAIRING_URL = "pairing_url"
        const val EXTRA_ORIGIN = "origin"
        private const val DISCOVERY_THROTTLE_MS = 3000L
        private const val LAUNCH_PREFS = "dsh_carry_launch"
        private const val KEY_WELCOME_SEEN = "welcome_seen"
    }
}

internal enum class ErrorOverlayTone { ERROR, WARN }

/** Shared upgraded error card used by both the session container and the isolated preview activity. */
@Composable
internal fun ErrorOverlay(
    message: String,
    onRetry: (() -> Unit)?,
    onBack: () -> Unit,
    title: String? = null,
    retryLabel: String? = null,
    backLabel: String? = null,
    iconRes: Int? = null,
    tone: ErrorOverlayTone = ErrorOverlayTone.ERROR,
    origin: String? = null,
) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = {},
            ),
        contentAlignment = Alignment.Center,
    ) {
        Surface(
            shape = RoundedCornerShape(20.dp),
            color = MaterialTheme.colorScheme.surface,
            tonalElevation = 0.dp,
            shadowElevation = 0.dp,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
            modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp),
        ) {
            Column(
                modifier = Modifier.fillMaxWidth().padding(start = 22.dp, end = 22.dp, top = 26.dp, bottom = 20.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                if (iconRes != null) {
                    val warn = tone == ErrorOverlayTone.WARN
                    Box(
                        modifier = Modifier
                            .size(48.dp)
                            .background(
                                if (warn) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.errorContainer,
                                RoundedCornerShape(14.dp),
                            ),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            painter = painterResource(iconRes),
                            contentDescription = null,
                            tint = if (warn) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.error,
                            modifier = Modifier.size(24.dp),
                        )
                    }
                    Spacer(Modifier.height(14.dp))
                }
                Text(
                    title ?: stringResource(R.string.session_error_title),
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                    textAlign = TextAlign.Center,
                )
                Spacer(Modifier.height(8.dp))
                Text(
                    message,
                    fontSize = 13.5.sp,
                    lineHeight = 21.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center,
                )
                Spacer(Modifier.height(12.dp))
                if (!origin.isNullOrBlank()) {
                    Text(
                        origin,
                        modifier = Modifier
                            .padding(bottom = 18.dp)
                            .background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(8.dp))
                            .padding(horizontal = 10.dp, vertical = 4.dp),
                        fontSize = 12.sp,
                        fontFamily = FontFamily.Monospace,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                    )
                }
                if (onRetry != null) {
                    Button(
                        onClick = onRetry,
                        modifier = Modifier.fillMaxWidth().height(46.dp),
                        shape = RoundedCornerShape(12.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = MaterialTheme.colorScheme.primary,
                            contentColor = MaterialTheme.colorScheme.onPrimary,
                        ),
                        contentPadding = PaddingValues(horizontal = 16.dp),
                    ) {
                        Text(retryLabel ?: stringResource(R.string.session_action_reload), fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold)
                    }
                    Spacer(Modifier.height(2.dp))
                }
                TextButton(
                    onClick = onBack,
                    modifier = Modifier.fillMaxWidth().height(44.dp),
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurfaceVariant),
                ) {
                    Text(backLabel ?: stringResource(R.string.session_action_back_to_hosts), fontSize = 14.sp, fontWeight = FontWeight.Medium)
                }
            }
        }
    }
}

@Composable
private fun SessionFailureOverlay(
    failure: SessionFailure,
    expectedOrigin: String,
    onRetry: () -> Unit,
    onBack: () -> Unit,
) {
    when (failure.kind) {
        SessionErrorKind.OFFLINE -> ErrorOverlay(
            title = stringResource(R.string.session_error_offline_title),
            message = stringResource(R.string.session_error_offline_message),
            origin = Uri.parse(expectedOrigin).authority ?: expectedOrigin,
            iconRes = R.drawable.ic_wifi_off,
            onRetry = onRetry,
            onBack = onBack,
        )
        SessionErrorKind.SSL -> ErrorOverlay(
            title = stringResource(R.string.session_error_ssl_title),
            message = stringResource(R.string.session_error_ssl_message),
            origin = expectedOrigin,
            iconRes = R.drawable.ic_shield_alert,
            tone = ErrorOverlayTone.WARN,
            onRetry = onRetry,
            onBack = onBack,
        )
        SessionErrorKind.PAIRING -> ErrorOverlay(
            title = stringResource(R.string.session_error_pairing_title),
            message = stringResource(R.string.session_error_pairing_message),
            iconRes = R.drawable.ic_link_off,
            tone = ErrorOverlayTone.WARN,
            onRetry = null,
            onBack = onBack,
        )
        SessionErrorKind.GENERIC -> ErrorOverlay(
            title = stringResource(R.string.session_error_title),
            message = failure.message ?: stringResource(R.string.session_error_unable_to_open),
            iconRes = R.drawable.ic_link_off,
            tone = ErrorOverlayTone.WARN,
            onRetry = null,
            onBack = onBack,
        )
    }
}

@Composable
private fun SessionLoadingScreen(
    hostName: String,
    routeLabel: String,
    chinese: Boolean,
    bootState: SessionBootState?,
    onBack: () -> Unit,
) {
    val transition = rememberInfiniteTransition(label = "session-loading")
    val glowScale by transition.animateFloat(
        initialValue = 0.97f,
        targetValue = 1.03f,
        animationSpec = infiniteRepeatable(tween(1800, easing = FastOutSlowInEasing), RepeatMode.Reverse),
        label = "session-glow-scale",
    )
    val glowAlpha by transition.animateFloat(
        initialValue = 0.25f,
        targetValue = 0.55f,
        animationSpec = infiniteRepeatable(tween(1800, easing = FastOutSlowInEasing), RepeatMode.Reverse),
        label = "session-glow-alpha",
    )
    val flowPhase by transition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(1250, easing = LinearEasing), RepeatMode.Restart),
        label = "session-progress-flow",
    )
    val shimmerPhase by transition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(1600, easing = LinearEasing), RepeatMode.Restart),
        label = "session-progress-shimmer",
    )
    val determinate = SessionLoadingPolicy.determinateProgress(bootState)
    val animatedProgress by animateFloatAsState(
        targetValue = determinate ?: 0f,
        animationSpec = tween(durationMillis = 520, easing = FastOutSlowInEasing),
        label = "session-progress",
    )
    val fillAlpha by animateFloatAsState(
        targetValue = if (determinate != null) 1f else 0f,
        animationSpec = tween(durationMillis = 280),
        label = "session-progress-fill-alpha",
    )
    val flowAlpha by animateFloatAsState(
        targetValue = if (determinate == null) 1f else 0f,
        animationSpec = tween(durationMillis = 240),
        label = "session-progress-flow-alpha",
    )
    val statusText = SessionLoadingCopy.statusText(bootState, chinese)
    val failed = bootState?.stage == BootStage.FAILED
    val dotColor = when (SessionLoadingPolicy.statusTone(bootState?.stage)) {
        SessionStatusTone.BRAND -> Color(0xFF0E9CE4)
        SessionStatusTone.SUCCESS -> Color(0xFF22C55E)
        SessionStatusTone.ERROR -> MaterialTheme.colorScheme.error
    }
    val dark = isSystemInDarkTheme()
    val trackColor = if (dark) Color(0xFF1D4EB8).copy(alpha = 0.30f) else Color(0xFF1D4EB8).copy(alpha = 0.10f)
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = {},
            ),
    ) {
        Column(
            modifier = Modifier.align(Alignment.Center).fillMaxWidth().padding(horizontal = 28.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Box(modifier = Modifier.size(96.dp), contentAlignment = Alignment.Center) {
                Box(
                    modifier = Modifier
                        .requiredSize(164.dp)
                        .graphicsLayer {
                            scaleX = glowScale
                            scaleY = glowScale
                            alpha = glowAlpha
                        }
                        .background(
                            Brush.radialGradient(
                                colors = listOf(
                                    Color(0xFF00D0FE).copy(alpha = 0.95f),
                                    Color(0xFF0E9CE4).copy(alpha = 0.55f),
                                    Color(0xFF1D4EB8).copy(alpha = 0.18f),
                                    Color.Transparent,
                                ),
                            ),
                            CircleShape,
                        ),
                )
                Box(
                    modifier = Modifier
                        .size(96.dp)
                        .shadow(
                            elevation = 16.dp,
                            shape = RoundedCornerShape(26.dp),
                            ambientColor = Color(0x331D4EB8),
                            spotColor = Color(0x401D4EB8),
                        )
                        .background(Color.White, RoundedCornerShape(26.dp)),
                    contentAlignment = Alignment.Center,
                ) {
                    Image(
                        painter = painterResource(R.drawable.ic_dsh_logo_clean),
                        contentDescription = null,
                        modifier = Modifier.size(78.dp),
                    )
                }
            }
            Spacer(Modifier.height(20.dp))
            Text(
                hostName,
                fontSize = 20.sp,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onBackground,
                textAlign = TextAlign.Center,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(10.dp))
            Row(
                modifier = Modifier
                    .background(
                        MaterialTheme.colorScheme.onBackground.copy(alpha = if (dark) 0.08f else 0.05f),
                        RoundedCornerShape(50),
                    )
                    .padding(horizontal = 12.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(modifier = Modifier.size(6.dp).background(dotColor, CircleShape))
                Spacer(Modifier.width(6.dp))
                Text(
                    routeLabel,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Medium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            Spacer(Modifier.height(30.dp))
            Canvas(modifier = Modifier.width(220.dp).height(6.dp)) {
                val radius = CornerRadius(size.height / 2f, size.height / 2f)
                drawRoundRect(color = trackColor, cornerRadius = radius)
                val fraction = animatedProgress.coerceIn(0f, 1f)
                if (fillAlpha > 0.001f && fraction > 0f) {
                    val fillWidth = (size.width * fraction).coerceIn(size.height, size.width)
                    val fillSize = Size(fillWidth, size.height)
                    val fillBrush = Brush.horizontalGradient(
                        colors = listOf(Color(0xFF1D4EB8), Color(0xFF0E9CE4), Color(0xFF00D0FE)),
                        startX = 0f,
                        endX = size.width,
                    )
                    drawRoundRect(brush = fillBrush, size = fillSize, cornerRadius = radius, alpha = fillAlpha)
                    val band = (fillWidth * 0.6f).coerceAtLeast(size.height * 2f)
                    val center = -band + shimmerPhase * (fillWidth + 2f * band)
                    val shimmerBrush = Brush.horizontalGradient(
                        colorStops = arrayOf(
                            0f to Color.Transparent,
                            0.5f to Color.White.copy(alpha = 0.46f),
                            1f to Color.Transparent,
                        ),
                        startX = center - band / 2f,
                        endX = center + band / 2f,
                    )
                    drawRoundRect(brush = shimmerBrush, size = fillSize, cornerRadius = radius, alpha = fillAlpha)
                }
                if (flowAlpha > 0.001f) {
                    val segment = size.width * 0.38f
                    val x = -segment + flowPhase * (size.width + segment)
                    val flowBrush = Brush.horizontalGradient(
                        colors = listOf(Color(0xFF1D4EB8), Color(0xFF0E9CE4), Color(0xFF00D0FE)),
                        startX = x,
                        endX = x + segment,
                    )
                    drawRoundRect(
                        brush = flowBrush,
                        topLeft = Offset(x, 0f),
                        size = Size(segment, size.height),
                        cornerRadius = radius,
                        alpha = flowAlpha,
                    )
                }
            }
            Spacer(Modifier.height(14.dp))
            Crossfade(targetState = statusText, animationSpec = tween(260), label = "session-loading-status") { text ->
                Text(
                    text,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Medium,
                    color = if (failed) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center,
                )
            }
        }
        TextButton(
            onClick = onBack,
            modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 16.dp),
            colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurfaceVariant),
        ) {
            Text(stringResource(R.string.session_loading_back), fontSize = 13.sp, fontWeight = FontWeight.Medium)
        }
    }
}

/** Pure URL classification for workspace home vs pairing pages. */
internal object SessionPagePolicy {
    private fun pathOf(url: String?): String? {
        if (url.isNullOrBlank()) return null
        return runCatching { URI(url).rawPath }.getOrNull()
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

    /** Server-rendered denial/unavailable pages reuse the workspace path, so recognize their titles. */
    fun isNonWorkspaceTitle(title: String?): Boolean {
        val normalized = title?.trim()?.lowercase(Locale.ROOT) ?: return false
        if (normalized.isEmpty()) return false
        return normalized in NON_WORKSPACE_TITLES
    }

    private val NON_WORKSPACE_TITLES = setOf(
        "设备尚未授权",
        "device not authorized",
        "需要重新连接",
        "connect again",
        "电脑暂时没有响应",
        "your computer is not responding",
    )
}

internal enum class SessionBackAction { DISMISS_POPUP, WEB_BACK, RETURN_TO_HOSTS, SHOW_EXIT_HINT, MOVE_TO_BACKGROUND }

/** Back-button priority: popup, web history, error/pairing pages, then double-back to background. */
internal object SessionBackPolicy {
    const val EXIT_HINT_WINDOW_MS = 2_000L

    fun decide(
        hasPopup: Boolean,
        canGoBack: Boolean,
        hasErrorOverlay: Boolean,
        isPairingPage: Boolean,
        invalidLaunch: Boolean,
        lastHintAtMs: Long?,
        nowMs: Long,
        hasHostListInBackStack: Boolean = true,
    ): SessionBackAction {
        if (hasPopup) return SessionBackAction.DISMISS_POPUP
        if (canGoBack) return SessionBackAction.WEB_BACK
        if (invalidLaunch || hasErrorOverlay || isPairingPage) return SessionBackAction.RETURN_TO_HOSTS
        if (!hasHostListInBackStack) return SessionBackAction.RETURN_TO_HOSTS
        if (lastHintAtMs != null && nowMs >= lastHintAtMs && nowMs - lastHintAtMs <= EXIT_HINT_WINDOW_MS) {
            return SessionBackAction.MOVE_TO_BACKGROUND
        }
        return SessionBackAction.SHOW_EXIT_HINT
    }
}

internal enum class SessionStatusTone { BRAND, SUCCESS, ERROR }

internal object SessionLoadingPolicy {
    const val READY_FADE_MS = 200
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
}
