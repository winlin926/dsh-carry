package com.winlin926.dshcarry.ui

import android.Manifest
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.drawable.ColorDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.ActionMode
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowManager
import android.webkit.URLUtil
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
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
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.winlin926.dshcarry.BuildConfig
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.data.AppCacheState
import com.winlin926.dshcarry.data.AppThemePolicy
import com.winlin926.dshcarry.data.AppThemeState
import com.winlin926.dshcarry.data.HostStore
import com.winlin926.dshcarry.engine.BootStage
import com.winlin926.dshcarry.engine.BrowserEngineFactory
import com.winlin926.dshcarry.engine.EngineSchemes
import com.winlin926.dshcarry.engine.GeckoRuntimeHolder
import com.winlin926.dshcarry.engine.LaunchTiming
import com.winlin926.dshcarry.engine.NetworkState
import com.winlin926.dshcarry.engine.SessionBootState
import com.winlin926.dshcarry.engine.SessionBrowserEngine
import com.winlin926.dshcarry.engine.SessionEngineHost
import com.winlin926.dshcarry.engine.WebBackResult
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.effectiveRoutes
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.net.RouteAccess
import com.winlin926.dshcarry.net.DiscoveryClient
import com.winlin926.dshcarry.net.HostUrlPolicy
import com.winlin926.dshcarry.net.LanFastProbe
import com.winlin926.dshcarry.net.LanPrefetch
import com.winlin926.dshcarry.net.ParallelPrefetchHandle
import com.winlin926.dshcarry.net.ProbeOutcome
import com.winlin926.dshcarry.net.RouteReachabilityCache
import com.winlin926.dshcarry.notify.NotificationMonitorService
import com.winlin926.dshcarry.notify.NotificationPrefs
import com.winlin926.dshcarry.update.AppCompatibilityPolicy
import com.winlin926.dshcarry.update.AppUpdateManager
import com.winlin926.dshcarry.update.AppUpdatePhase
import com.winlin926.dshcarry.update.AppUpdateSnapshot
import com.winlin926.dshcarry.update.AppUpdateStore
import com.winlin926.dshcarry.update.UpdateManifest
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

/** Main session container backed by bundled GeckoView 150. */
private enum class SessionErrorKind { OFFLINE, SSL, PAIRING, GENERIC, ENGINE }

private data class SessionFailure(val kind: SessionErrorKind, val message: String? = null)

private data class PublicSwitchPrompt(
    val targetOrigin: String,
    val riskNote: String,
    val isPublic: Boolean,
)

private data class UnauthorizedRoutePrompt(
    val targetOrigin: String,
    val isPublic: Boolean,
)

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
    private var deletedNotificationLaunch = false
    private var requestedEntryOrigin: String? = null
    private var engine: SessionBrowserEngine? = null
    private var pageError by mutableStateOf<SessionFailure?>(null)
    private var pageLoaded by mutableStateOf(false)
    private var currentPageUrl by mutableStateOf<String?>(null)
    private var bootState by mutableStateOf<SessionBootState?>(null)
    private var loadingShown by mutableStateOf(false)
    private var launchStalled by mutableStateOf(false)
    private var launchSlow by mutableStateOf(false)
    private var launchAttempt by mutableStateOf(0)
    private var launchFirstRun by mutableStateOf(false)
    private var launchModeResolved = false
    private var isNewHostLaunch = false
    private var loadingHomeTarget by mutableStateOf(false)
    private var nonWorkspaceDocument = false
    private var failureDocument by mutableStateOf(false)
    private data class ExitHint(val home: WebBackResult.Home, val pressedAt: Long)
    private var exitHint: ExitHint? = null
    private var actionMode: ActionMode? = null
    private lateinit var exitLabel: BackHintView
    private var backEpoch = 0L

    private fun resetBackSequence() {
        exitHint = null
        if (::exitLabel.isInitialized) exitLabel.dismiss()
        backEpoch++
    }
    private var lastDiscoveryAt: Long = 0L
    private val mainHandler = Handler(Looper.getMainLooper())
    private val landingLock = Any()
    private var pendingBackgroundNotifyEnable = false
    private var autoUpdateChecked = false
    private var hostLinkedUpdateChecked = false
    private var availableUpdate by mutableStateOf<UpdateManifest?>(null)
    private var updateSuggestedByHost by mutableStateOf(false)
    private var requiredUpdateVersion by mutableStateOf<String?>(null)
    private var pendingTargetOrigin: String? = null
    private var pendingTargetName: String? = null
    private var lastTimedBootStage: BootStage? = null
    @Volatile private var lanProbeTarget: String? = null
    @Volatile private var lanProbeCandidates: List<String> = emptyList()
    @Volatile private var lanProbeNetworkState: NetworkState = NetworkState.UNKNOWN
    @Volatile private var lanProbeHandle: ParallelPrefetchHandle? = null
    @Volatile private var lanProbeResult: String? = null
    @Volatile private var lanProbeLatch = CountDownLatch(1)
    @Volatile private var networkSwitchEpoch = 0
    @Volatile private var pendingPageStateRestore: PageStateSnapshot? = null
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

    private var reserveBannerSpace = false
    private var nextHostOrigin: String? = null
    private var retriedLaunch = false
    private var retryPending = false
    private val retryStartup = Runnable {
        if (retryPending && !isFinishing && !isDestroyed && loadingShown && pageError == null) retryLoad()
    }
    private var dismissedUpdate: Int? = null
    private val sessionUpdateListener: (AppUpdateSnapshot) -> Unit = { snapshot ->
        val candidate = (snapshot.phase as? AppUpdatePhase.Available)?.manifest
        availableUpdate = candidate?.takeIf {
            !BuildConfig.DEBUG && it.versionCode != dismissedUpdate && !AppUpdateStore(applicationContext).isSkippedForAutoCheck(it.versionCode)
        }
    }
    private var publicSwitchPrompt by mutableStateOf<PublicSwitchPrompt?>(null)
    private var unauthorizedRoutePrompt by mutableStateOf<UnauthorizedRoutePrompt?>(null)
    private val filePicker = SessionFilePicker(this) { code, data -> engine?.deliverFileChooserResult(code, data) }
    private val notificationPermissionLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        onNotificationPermissionResult(granted)
    }
    private val settingsLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        syncSystemBarAppearance()
        refreshBackgroundNotifyUi()
        if (result.resultCode != RESULT_OK) return@registerForActivityResult
        when (result.data?.getStringExtra(SettingsActivity.EXTRA_RESULT_ACTION)) {
            SettingsActivity.ACTION_OPEN_HOST_LIST -> returnToHostList(clearTask = false)
            SettingsActivity.ACTION_SWITCH_ROUTE -> {
                switchActiveRoute(result.data?.getStringExtra(SettingsActivity.EXTRA_RESULT_ROUTE_ORIGIN))
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        AppThemeState.init(this)
        enableEdgeToEdge()
        syncSystemBarAppearance()
        store = HostStore(applicationContext)
        savedInstanceState?.getString(STATE_NEXT_HOST)?.let { restored ->
            val record = store.findByOrigin(restored)
            if (record == null) {
                returnToHostList(clearTask = false)
                return
            }
            setIntent(Intent(this, SessionWebViewActivity::class.java).putExtra(EXTRA_ORIGIN, record.origin))
        }
        parseLaunchIntent(intent)
        if (deletedNotificationLaunch) {
            returnToHostList(clearTask = false)
            return
        }
        LaunchTiming.beginSession()
        currentPageUrl = initialUrlValue
        if (BuildConfig.DEBUG) {
            BrowserEngineFactory.enableDebugInspection()
        }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                handleBackPressed()
            }
        })
        val validLaunch = expectedOrigin.isNotEmpty() && initialUrlValue != null
        if (validLaunch) {
            store.setStayOnHostList(false)
            beginLoading(SessionPagePolicy.isWorkspaceHome(initialUrlValue, expectedOrigin))
            startLanEntryProbe()
            // Overlap Gecko extension startup with the first Compose layout and the LAN probe.
            LaunchTiming.mark("gecko_init_trigger")
            BrowserEngineFactory.runtime(this)
        }
        val root = FrameLayout(this)
        var imeVisible = false
        // Apply the per-edge union once. Both Gecko views and the Compose overlays share
        // this viewport. Keep Gecko's own decor listener intact for keyboard events.
        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            // The IME can consume Back before the activity sees it. Observe the
            // transition once for both system and app-initiated keyboard dismissal.
            val shown = insets.isVisible(WindowInsetsCompat.Type.ime())
            if (imeVisible != shown) {
                imeVisible = shown
                resetBackSequence()
                if (!shown && hasWindowFocus() && !isFinishing && !loadingShown) {
                    engine?.onKeyboardHidden()
                }
            }
            val safe = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or
                    WindowInsetsCompat.Type.ime(),
            )
            view.setPadding(safe.left, safe.top, safe.right, safe.bottom)
            WindowInsetsCompat.CONSUMED
        }
        if (validLaunch) {
            val browser = BrowserEngineFactory.createSessionEngine(this, this, pageBackground(isNightMode(resources)).toArgb())
            engine = browser
            root.addView(browser.view, MATCH_PARENT, MATCH_PARENT)
        }
        val overlays = ComposeView(this)
        overlays.addOnLayoutChangeListener { _, _, top, _, bottom, _, _, _, _ ->
            if (reserveBannerSpace) setBrowserInset(bottom - top)
        }
        overlays.setContent { SessionOverlays(overlays) }
        root.addView(overlays, MATCH_PARENT, WRAP_CONTENT)
        exitLabel = BackHintView(root)
        setContentView(root)
        engine?.loadInitial()
    }

    // A measured top inset keeps the DSH title, drawers and plugin controls reachable at any text scale.
    private fun setBrowserInset(height: Int) {
        val browser = engine?.view ?: return
        val params = browser.layoutParams as? FrameLayout.LayoutParams ?: return
        if (params.topMargin == height) return
        params.topMargin = height
        browser.layoutParams = params
    }

    @Composable
    private fun SessionOverlays(overlays: ComposeView) {
        val validLaunch = engine != null
        val launch = validLaunch && loadingShown && loadingHomeTarget
        val requiredVersion = requiredUpdateVersion?.takeIf { validLaunch && !loadingShown && pageError == null }
        val blocking = !validLaunch || pageError != null || launch || requiredVersion != null
        val update = availableUpdate?.takeIf { validLaunch && !loadingShown && pageError == null && requiredVersion == null }
        val switchPrompt = publicSwitchPrompt?.takeIf { validLaunch && !blocking }
        val unauthPrompt = unauthorizedRoutePrompt?.takeIf { validLaunch && !blocking }
        val showRecovery = failureDocument && !blocking
        val visible = blocking || update != null || switchPrompt != null || unauthPrompt != null || showRecovery
        SideEffect {
            reserveBannerSpace = visible && !blocking
            if (!reserveBannerSpace) setBrowserInset(0)
            else if (overlays.visibility == View.VISIBLE && overlays.height < ((overlays.parent as? View)?.height ?: 0)) setBrowserInset(overlays.height)
            overlays.visibility = if (visible) View.VISIBLE else View.GONE
            engine?.view?.importantForAccessibility = if (blocking) {
                View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
            } else {
                View.IMPORTANT_FOR_ACCESSIBILITY_AUTO
            }
        }
        LaunchedEffect(Unit) {
            withFrameNanos { }
            LaunchTiming.mark("compose_first_frame")
        }
        LaunchedEffect(blocking) {
            if (!blocking && engine?.hasPopup() == false) {
                engine?.view?.requestFocus()
            }
        }
        if (!visible) return
        DshOverlayTheme {
            val chinese = SessionLoadingCopy.isChinese(LocalConfiguration.current.locales[0].language)
            if (validLaunch) {
                pageError?.let { failure ->
                    SessionFailureOverlay(
                        failure = failure,
                        expectedOrigin = expectedOrigin,
                        onRetry = { retryLoad() },
                        onBack = { returnToHostList(clearTask = false) },
                    )
                }
            } else {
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
            if (showRecovery) {
                Surface(color = MaterialTheme.colorScheme.surface) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                        TextButton(onClick = { returnToHostList(clearTask = false) }) {
                            Text(if (chinese) "切换电脑或重新扫码" else "Switch computer or rescan")
                        }
                        TextButton(onClick = { retryLoad() }) { Text(if (chinese) "重试" else "Retry") }
                    }
                }
            }
            if (switchPrompt != null && !showRecovery) {
                SessionActionBanner(
                    title = switchPrompt.riskNote,
                    actionLabel = stringResource(if (switchPrompt.isPublic) R.string.session_switch_public_button else R.string.session_switch_route),
                    onAction = {
                        publicSwitchPrompt = null
                        // The user may have edited or saved a draft while reading the warning.
                        verifyAndSwitchToOrigin(switchPrompt.targetOrigin, switchPrompt.isPublic, acknowledged = true)
                    },
                    onDismiss = { publicSwitchPrompt = null },
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                )
            } else if (unauthPrompt != null && !showRecovery) {
                SessionActionBanner(
                    title = stringResource(
                        if (unauthPrompt.isPublic) R.string.session_unauthorized_public_note
                        else R.string.session_unauthorized_route_note,
                    ),
                    actionLabel = stringResource(R.string.session_unauthorized_pair_action),
                    onAction = {
                        unauthorizedRoutePrompt = null
                        openPairingScanner()
                    },
                    onDismiss = { unauthorizedRoutePrompt = null },
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                )
            }
            if (requiredVersion != null) {
                ErrorOverlay(
                    title = stringResource(R.string.update_required_title),
                    message = stringResource(R.string.update_required_message, BuildConfig.VERSION_NAME, requiredVersion),
                    retryLabel = stringResource(R.string.update_required_action),
                    backLabel = stringResource(R.string.update_switch_host_action),
                    iconRes = R.drawable.ic_update,
                    tone = ErrorOverlayTone.WARN,
                    onRetry = { openAppUpdate() },
                    onBack = { returnToHostList(clearTask = false) },
                )
            }
            update?.takeUnless { showRecovery || switchPrompt != null || unauthPrompt != null }?.let { manifest ->
                SessionUpdateBanner(
                    versionName = manifest.versionName,
                    hostTriggered = updateSuggestedByHost,
                    chinese = chinese,
                    onUpdate = {
                        if (openAppUpdate()) {
                            dismissedUpdate = manifest.versionCode
                            availableUpdate = null
                        }
                    },
                    onDismiss = {
                        dismissedUpdate = manifest.versionCode
                        availableUpdate = null
                    },
                    modifier = Modifier
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                )
            }
            if (launch) {
                key(launchAttempt) {
                    SessionLaunchExperience(
                        firstRun = launchFirstRun,
                        chinese = chinese,
                        bootState = bootState,
                        stalled = launchStalled,
                        slow = launchSlow,
                        hosts = remember(launchAttempt) { store.getAll() },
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

    private fun parseLaunchIntent(intent: Intent?) {
        expectedOrigin = ""
        hostOrigin = ""
        initialUrlValue = null
        invalidLaunchMessage = null
        invalidLaunchKind = SessionErrorKind.GENERIC
        deletedNotificationLaunch = false
        requestedEntryOrigin = null
        pageLoaded = false
        isNewHostLaunch = false
        val pairingRaw = intent?.getStringExtra(EXTRA_PAIRING_URL)
        val originRaw = intent?.getStringExtra(EXTRA_ORIGIN)
        val fromNotification = intent?.getBooleanExtra(EXTRA_FROM_NOTIFICATION, false) == true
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
                    isNewHostLaunch = true
                }
            }
            !originRaw.isNullOrBlank() -> {
                val origin = HostUrlPolicy.normalizeHostOrigin(originRaw)
                if (origin == null) {
                    invalidLaunchMessage = getString(R.string.session_error_invalid_origin)
                } else {
                    val existing = store.findByOriginOrRoute(origin)
                    if (fromNotification && existing == null) {
                        // Never re-register a deleted host when tapping an old notification.
                        deletedNotificationLaunch = true
                        return
                    }
                    val canonical = existing?.origin ?: origin
                    hostOrigin = canonical
                    expectedOrigin = canonical
                    initialUrlValue = "$canonical/"
                    val explicitEntry = intent.getStringExtra(EXTRA_ENTRY_ORIGIN)
                        ?.let { HostUrlPolicy.normalizeHostOrigin(it) }
                        ?.takeIf { it != canonical }
                    requestedEntryOrigin = explicitEntry ?: origin.takeIf { it != canonical }
                    isNewHostLaunch = intent.getBooleanExtra(EXTRA_NEW_HOST, false) == true || existing == null
                    if (!fromNotification) registerHost(canonical)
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

    private fun alternateEntryCandidates(
        networkState: NetworkState = LaunchTiming.detectNetworkState(applicationContext),
        includeExplicitEntry: Boolean = true,
    ): List<String> {
        val canonical = hostOrigin.ifEmpty { expectedOrigin }
        if (!loadingHomeTarget || canonical.isEmpty()) return emptyList()
        if (intent?.getStringExtra(EXTRA_PAIRING_URL)?.isNotBlank() == true) return emptyList()
        val record = store.findByOriginOrRoute(canonical) ?: return emptyList()
        val ordered = ArrayList<String>()
        fun addIfEligible(candidate: String?) {
            val normalized = candidate?.let { HostUrlPolicy.normalizeHostOrigin(it) } ?: return
            if (normalized == canonical || normalized in ordered) return
            if (store.isRevoked(normalized)) return
            if (!RouteAccess.candidate(record, normalized, store.findByOrigin(normalized))) return
            ordered.add(normalized)
        }
        if (includeExplicitEntry) {
            addIfEligible(requestedEntryOrigin)
        }
        val preferred = record.preferredRouteOrigin
        if (preferred != null && preferred != canonical &&
            record.effectiveRoutes().any { it.origin == preferred && it.type != HostRouteType.LAN }
        ) {
            addIfEligible(preferred)
        }
        val cached = RouteReachabilityCache.shared.get(canonical, networkState)
        val skipLanForCachedVpn = networkState.needsVpnLanProbe() && cached == RouteReachabilityCache.Entry.Unreachable
        if (!skipLanForCachedVpn) {
            val cachedOrigin = (cached as? RouteReachabilityCache.Entry.Reachable)?.origin
            val lanCandidates = LanEntryPolicy.selectCandidates(
                record = record,
                currentOrigin = canonical,
                networkState = networkState,
                pairingLaunch = false,
            )
            if (cachedOrigin != null && cachedOrigin in lanCandidates) {
                addIfEligible(cachedOrigin)
            }
            for (lan in lanCandidates) addIfEligible(lan)
        }
        // If canonical itself is a LAN address and we are off local Wi-Fi/Ethernet, also consider public routes.
        val canonicalIsLan = record.effectiveRoutes().firstOrNull { it.origin == canonical }?.type == HostRouteType.LAN ||
            HostUrlPolicy.isPrivateOrLoopbackHost(Uri.parse(canonical).host.orEmpty())
        if (canonicalIsLan && !networkState.isLocalPhysical()) {
            for (pub in LanEntryPolicy.publicCandidates(record, canonical, store::isRevoked)) {
                addIfEligible(pub)
            }
        }
        return ordered
    }

    private fun startLanEntryProbe() {
        val networkState = LaunchTiming.detectNetworkState(applicationContext)
        val candidates = alternateEntryCandidates(networkState, includeExplicitEntry = true)
        lanProbeNetworkState = networkState
        lanProbeCandidates = candidates
        lanProbeTarget = candidates.firstOrNull()
        lanProbeResult = null
        lanProbeHandle?.cancel()
        lanProbeHandle = null
        val latch = CountDownLatch(1)
        lanProbeLatch = latch
        if (candidates.isEmpty()) {
            LanPrefetch.clear()
            latch.countDown()
            return
        }
        val canonical = hostOrigin.ifEmpty { expectedOrigin }
        val budget = if (networkState.needsVpnLanProbe()) {
            SessionLaunchPolicy.VPN_LAN_PROBE_TIMEOUT_MS
        } else {
            SessionLaunchPolicy.LAN_PROBE_TIMEOUT_MS
        }
        val prefetched = LanPrefetch.consumeCandidates(canonical, candidates)
        if (prefetched != null) {
            lanProbeHandle = prefetched
            LaunchTiming.mark(
                "lan_probe_start",
                mapOf("candidates" to candidates.size, "prefetched" to true, "physical" to networkState.physical, "vpn" to networkState.vpn),
            )
            latch.countDown()
            return
        }
        LaunchTiming.mark(
            "lan_probe_start",
            mapOf("candidates" to candidates.size, "prefetched" to false, "physical" to networkState.physical, "vpn" to networkState.vpn),
        )
        LanPrefetch.startCandidates(canonical, candidates, budget)
        lanProbeHandle = LanPrefetch.consumeCandidates(canonical, candidates)
        latch.countDown()
    }

    override val lanEntryTarget: String? get() = lanProbeTarget

    override val hasAlternateEntryProbe: Boolean get() = lanProbeCandidates.isNotEmpty()

    override fun awaitLanEntry(timeoutMs: Long): String? {
        if (lanProbeCandidates.isEmpty()) return null
        val latch = lanProbeLatch
        return try {
            latch.await(timeoutMs.coerceAtLeast(1L), TimeUnit.MILLISECONDS)
            lanProbeResult
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
            null
        }
    }

    override fun awaitAuthorizedAlternateEntry(timeoutMs: Long): String? {
        val handle = lanProbeHandle ?: return null
        lanProbeHandle = null
        val canonical = hostOrigin.ifEmpty { expectedOrigin }
        val record = store.findByOriginOrRoute(canonical) ?: return null
        val networkState = lanProbeNetworkState
        val candidates = lanProbeCandidates
        val started = SystemClock.uptimeMillis()
        val winner = runCatching {
            runBlocking {
                withTimeoutOrNull(timeoutMs.coerceAtLeast(1L)) {
                    handle.awaitFirstMatch(expectedFingerprint = record.fingerprint) { candidate ->
                        authorizeEntry(candidate)
                    }
                }
            }
        }.getOrNull()
        handle.cancel()
        val elapsed = SystemClock.uptimeMillis() - started
        val probedLan = candidates.any { origin ->
            record.effectiveRoutes().any { it.origin == origin && it.type == HostRouteType.LAN }
        }
        if (winner != null) {
            lanProbeResult = winner.origin
            val winnerIsLan = record.effectiveRoutes().any { it.origin == winner.origin && it.type == HostRouteType.LAN }
            if (winnerIsLan) {
                RouteReachabilityCache.shared.recordReachable(canonical, networkState, winner.origin)
            }
            LaunchTiming.mark(
                "lan_probe_ok",
                mapOf("latencyMs" to winner.result.latencyMs, "elapsedMs" to elapsed),
            )
            return winner.origin
        }
        lanProbeResult = null
        if (probedLan) {
            RouteReachabilityCache.shared.recordUnreachable(canonical, networkState)
        }
        LaunchTiming.mark(
            "lan_probe_failed",
            mapOf("elapsedMs" to elapsed, "outcome" to ProbeOutcome.OFFLINE.name),
        )
        return null
    }

    private fun authorizeEntryDetailed(origin: String): RouteAccess.AuthCheckResult = runCatching {
        val canonical = hostOrigin.ifEmpty { expectedOrigin }
        val record = store.findByOriginOrRoute(canonical) ?: return RouteAccess.AuthCheckResult.UNAUTHORIZED
        if (!RouteAccess.candidate(record, origin, store.findByOrigin(origin))) {
            return RouteAccess.AuthCheckResult.UNAUTHORIZED
        }
        val relay = record.effectiveRoutes().any { it.origin == origin && it.type == HostRouteType.SELF_HOSTED }
        val credential = RouteAccess.credential(GeckoRuntimeHolder.getCookieHeader(origin), relay)
        if (credential != null) {
            if (origin.startsWith("http://") && origin != record.origin) {
                val source = GeckoRuntimeHolder.getCookieHeader(record.origin)
                    ?: return RouteAccess.AuthCheckResult.UNAUTHORIZED
                if (credential == RouteAccess.credential(source, false)) {
                    return RouteAccess.AuthCheckResult.UNAUTHORIZED
                }
            }
            val result = RouteAccess.checkAuthorization(origin, credential)
            if (result == RouteAccess.AuthCheckResult.REVOKED) store.setRevoked(origin, true)
            return result
        }
        if (!RouteAccess.advertisedByGateway(record, origin)) return RouteAccess.AuthCheckResult.UNAUTHORIZED
        val source = RouteAccess.credential(GeckoRuntimeHolder.getCookieHeader(record.origin), false)
            ?: return RouteAccess.AuthCheckResult.UNAUTHORIZED
        val check = RouteAccess.checkAuthorization(origin, source)
        if (check != RouteAccess.AuthCheckResult.AUTHORIZED) {
            if (check == RouteAccess.AuthCheckResult.REVOKED) store.setRevoked(origin, true)
            return check
        }
        if (GeckoRuntimeHolder.mirrorCookie(record.origin, origin, 1800L)) {
            RouteAccess.AuthCheckResult.AUTHORIZED
        } else {
            RouteAccess.AuthCheckResult.TRANSIENT_ERROR
        }
    }.getOrDefault(RouteAccess.AuthCheckResult.TRANSIENT_ERROR)

    override fun authorizeEntry(origin: String): Boolean =
        authorizeEntryDetailed(origin) == RouteAccess.AuthCheckResult.AUTHORIZED

    override fun useLanEntry(origin: String) {
        val normalized = HostUrlPolicy.normalizeHostOrigin(origin) ?: return
        if (normalized == expectedOrigin) return
        expectedOrigin = normalized
        initialUrlValue = "$normalized/"
        LaunchTiming.mark("lan_entry_selected")
        GeckoRuntimeHolder.trackOriginCookies(normalized)
    }

    private fun currentPublicFallbackOrigin(): String? {
        val canonical = hostOrigin.ifEmpty { expectedOrigin }
        val record = store.findByOriginOrRoute(canonical)
        return LanEntryPolicy.publicFallbackOrigin(
            record = record,
            activeOrigin = expectedOrigin,
            hostOrigin = canonical,
            isRevoked = store::isRevoked,
        )
    }

    override val canReturnToPublic: Boolean
        get() = currentPublicFallbackOrigin() != null

    override fun confirmPublicEntry() {
        if (isFinishing || isDestroyed) return
        val target = currentPublicFallbackOrigin() ?: return
        verifyAndSwitchToOrigin(target, isPublicFallback = true, acknowledged = publicSwitchPrompt?.targetOrigin == target)
    }

    override fun probeActiveLanOverVpn(timeoutMs: Long): Boolean {
        val canonical = hostOrigin.ifEmpty { expectedOrigin }
        val active = expectedOrigin
        if (active.isEmpty()) return false
        val record = store.findByOriginOrRoute(canonical) ?: return false
        val activeIsLan = record.effectiveRoutes().firstOrNull { it.origin == active }?.type == HostRouteType.LAN ||
            HostUrlPolicy.isPrivateOrLoopbackHost(Uri.parse(active).host.orEmpty())
        if (!activeIsLan) return false
        val reachable = runCatching {
            runBlocking {
                LanFastProbe.probe(active, timeoutMs).matches(record.fingerprint)
            }
        }.getOrDefault(false)
        val vpnState = LaunchTiming.detectNetworkState(applicationContext)
        if (reachable) {
            RouteReachabilityCache.shared.recordReachable(canonical, vpnState, active)
        } else {
            RouteReachabilityCache.shared.recordUnreachable(canonical, vpnState)
        }
        LaunchTiming.mark("vpn_lan_probe", mapOf("lanReachable" to reachable))
        return reachable
    }

    override fun onNetworkStateChanged(state: NetworkState, lanReachableOverVpn: Boolean?) {
        if (isFinishing || isDestroyed) return
        // Invalidate even an in-flight, successful public probe when Wi-Fi comes back.
        val epoch = ++networkSwitchEpoch
        if (state.isLocalPhysical() || (state.needsVpnLanProbe() && lanReachableOverVpn == true)) {
            publicSwitchPrompt = null
            unauthorizedRoutePrompt = null
            return
        }
        val lanUnavailableWithInternet = (state.physical == "cellular" && !state.vpn) ||
            (state.needsVpnLanProbe() && lanReachableOverVpn == false)
        if (!lanUnavailableWithInternet || !pageLoaded || loadingShown || pageError != null) return
        val publicTarget = currentPublicFallbackOrigin() ?: return
        val canonical = hostOrigin.ifEmpty { expectedOrigin }
        val previous = expectedOrigin
        val record = store.findByOriginOrRoute(canonical) ?: return
        lanProbeScope.launch {
            val reachable = LanFastProbe.probe(publicTarget, 2_000L).matches(record.fingerprint)
            if (!reachable || networkSwitchEpoch != epoch) return@launch
            val auth = authorizeEntryDetailed(publicTarget)
            mainHandler.post {
                if (isDestroyed || isFinishing || expectedOrigin != previous || networkSwitchEpoch != epoch) return@post
                when (auth) {
                    RouteAccess.AuthCheckResult.AUTHORIZED -> {
                        unauthorizedRoutePrompt = null
                        val activeEngine = engine ?: return@post
                        activeEngine.inspectPageState(1_500L) { snapshot ->
                            if (isDestroyed || isFinishing || expectedOrigin != previous || networkSwitchEpoch != epoch) {
                                return@inspectPageState
                            }
                            val eval = RouteSwitchPolicy.evaluate(snapshot)
                            LaunchTiming.mark("route_switch_eval", mapOf("lossless" to eval.canAutoSwitch))
                            if (eval.canAutoSwitch) {
                                publicSwitchPrompt = null
                                executeVerifiedRouteSwitch(publicTarget, snapshot)
                            } else {
                                publicSwitchPrompt = PublicSwitchPrompt(
                                    targetOrigin = publicTarget,
                                    riskNote = RouteSwitchPolicy.riskSummary(eval.risks, chineseLocale()),
                                    isPublic = true,
                                )
                            }
                        }
                    }
                    RouteAccess.AuthCheckResult.UNAUTHORIZED,
                    RouteAccess.AuthCheckResult.REVOKED,
                    -> {
                        publicSwitchPrompt = null
                        unauthorizedRoutePrompt = UnauthorizedRoutePrompt(publicTarget, isPublic = true)
                    }
                    RouteAccess.AuthCheckResult.TRANSIENT_ERROR -> {
                        // Transient failure: keep working page and never demand rescan.
                    }
                }
            }
        }
    }

    override fun consumePendingPageStateRestore(): PageStateSnapshot? {
        val pending = pendingPageStateRestore
        pendingPageStateRestore = null
        return pending
    }

    private fun verifyAndSwitchToOrigin(
        target: String,
        isPublicFallback: Boolean,
        acknowledged: Boolean = false,
    ) {
        val normalized = HostUrlPolicy.normalizeHostOrigin(target) ?: return
        if (normalized == expectedOrigin) return
        val previous = expectedOrigin
        val canonical = hostOrigin.ifEmpty { expectedOrigin }
        val record = store.findByOriginOrRoute(canonical) ?: return
        val epoch = ++networkSwitchEpoch
        val request = CountDownLatch(0)
        lanProbeLatch = request
        lanProbeScope.launch {
            val probeOk = LanFastProbe.probe(normalized, 2_000L).matches(record.fingerprint)
            if (networkSwitchEpoch != epoch) return@launch
            if (!probeOk || lanProbeLatch !== request) {
                mainHandler.post {
                    if (isDestroyed || isFinishing || lanProbeLatch !== request) return@post
                    val message = if (chineseLocale()) "暂时无法确认这条线路可用，已保留当前会话。" else
                        "Could not verify this connection. Your current session is still open."
                    Toast.makeText(this@SessionWebViewActivity, message, Toast.LENGTH_SHORT).show()
                }
                return@launch
            }
            val auth = authorizeEntryDetailed(normalized)
            mainHandler.post {
                if (isDestroyed || isFinishing || hostOrigin != canonical ||
                    expectedOrigin != previous || lanProbeLatch !== request || networkSwitchEpoch != epoch
                ) return@post
                when (auth) {
                    RouteAccess.AuthCheckResult.AUTHORIZED -> {
                        publicSwitchPrompt = null
                        unauthorizedRoutePrompt = null
                        if (!pageLoaded) {
                            executeVerifiedRouteSwitch(normalized, null)
                            return@post
                        }
                        engine?.inspectPageState(1_500L) { snapshot ->
                            if (isFinishing || isDestroyed || networkSwitchEpoch != epoch || expectedOrigin != previous) return@inspectPageState
                            val evaluation = RouteSwitchPolicy.evaluate(snapshot)
                            if (acknowledged || evaluation.canAutoSwitch) {
                                executeVerifiedRouteSwitch(normalized, snapshot)
                            } else {
                                publicSwitchPrompt = PublicSwitchPrompt(
                                    normalized, RouteSwitchPolicy.riskSummary(evaluation.risks, chineseLocale()), isPublicFallback,
                                )
                            }
                        }
                    }
                    RouteAccess.AuthCheckResult.UNAUTHORIZED,
                    RouteAccess.AuthCheckResult.REVOKED,
                    -> {
                        publicSwitchPrompt = null
                        unauthorizedRoutePrompt = UnauthorizedRoutePrompt(normalized, isPublic = isPublicFallback)
                    }
                    RouteAccess.AuthCheckResult.TRANSIENT_ERROR -> {
                        val message = if (chineseLocale()) "暂时无法确认这条线路可用，已保留当前会话。" else
                            "Could not verify this connection. Your current session is still open."
                        Toast.makeText(this@SessionWebViewActivity, message, Toast.LENGTH_SHORT).show()
                    }
                }
            }
        }
    }

    private fun executeVerifiedRouteSwitch(targetOrigin: String, snapshot: PageStateSnapshot?) {
        val normalized = HostUrlPolicy.normalizeHostOrigin(targetOrigin) ?: return
        ++networkSwitchEpoch
        val targetUrl = RouteSwitchPolicy.targetUrl(normalized, snapshot?.path)
        pendingPageStateRestore = snapshot?.takeIf {
            it.draftText.isNotEmpty() || !it.sessionId.isNullOrBlank() || (!it.atBottom && it.scrollTop > 0)
        }
        publicSwitchPrompt = null
        unauthorizedRoutePrompt = null
        pageError = null
        pageLoaded = false
        bootState = null
        lastTimedBootStage = null
        beginLoading(true)
        expectedOrigin = normalized
        initialUrlValue = targetUrl
        currentPageUrl = targetUrl
        GeckoRuntimeHolder.trackOriginCookies(normalized)
        LaunchTiming.mark("route_switched")
        engine?.loadUrl(targetUrl)
    }

    private fun openPairingScanner() {
        runCatching {
            startActivity(Intent(this, QrScanActivity::class.java))
        }
    }

    private fun useCanonicalOrigin(origin: String) {
        val normalized = HostUrlPolicy.normalizeHostOrigin(origin) ?: return
        expectedOrigin = normalized
        initialUrlValue = "$normalized/"
        LaunchTiming.mark("canonical_entry_selected")
        GeckoRuntimeHolder.trackOriginCookies(normalized)
    }

    /** Called by the native bridge on the main thread after its origin check. */
    override fun getBackgroundNotifyStateJson(): String {
        val prefs = NotificationPrefs(applicationContext)
        val hosts = store.getAll()
        val target = if (hosts.size > 1 && prefs.getEnabled()) {
            hosts.firstOrNull { it.origin == prefs.getHostOrigin() }?.name ?: prefs.getHostName()
        } else null
        return JSONObject()
            .put("targetName", target)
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
        val runtimePermissionNeeded = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        if (!runtimePermissionNeeded) {
            prefs.setEnabled(true)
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
        resetBackSequence()
        val incomingPairing = intent.getStringExtra(EXTRA_PAIRING_URL)
        val incomingOrigin = intent.getStringExtra(EXTRA_ORIGIN)
        val fromNotification = intent.getBooleanExtra(EXTRA_FROM_NOTIFICATION, false)
        val canonicalActive = hostOrigin.ifEmpty { expectedOrigin }
        val activeRecord = canonicalActive.takeIf { it.isNotEmpty() }?.let { store.findByOriginOrRoute(it) }
        val incomingRecord = incomingOrigin?.let { store.findByOriginOrRoute(it) }
        val activeRoutes = activeRecord?.effectiveRoutes()?.map { it.origin }?.toSet().orEmpty()
        when (
            SessionIntentPolicy.decideNewIntent(
                incomingPairingUrl = incomingPairing,
                incomingOrigin = incomingOrigin,
                fromNotification = fromNotification,
                activeHostOrigin = hostOrigin,
                activeExpectedOrigin = expectedOrigin,
                activeHostId = activeRecord?.id,
                activeHostRoutes = activeRoutes,
                incomingHostId = incomingRecord?.id,
            )
        ) {
            NewIntentDecision.REUSE_ACTIVE -> {
                // Same computer (including LAN-switched sessions): keep active page, draft, and scroll intact.
                return
            }
            NewIntentDecision.IGNORE_DELETED_NOTIFICATION -> {
                if (expectedOrigin.isEmpty() || initialUrlValue == null) {
                    returnToHostList(clearTask = false)
                }
                return
            }
            NewIntentDecision.RECREATE -> {
                setIntent(intent)
                parseLaunchIntent(intent)
                if (deletedNotificationLaunch) {
                    returnToHostList(clearTask = false)
                    return
                }
                pageError = null
                pageLoaded = false
                recreate()
            }
        }
    }

    private fun retryTransientStartup(): Boolean {
        if (retryPending) return true
        if (retriedLaunch || !loadingShown || !loadingHomeTarget || bootState != null || pageError != null ||
            isFinishing || isDestroyed || intent.hasExtra(EXTRA_PAIRING_URL)
        ) return false
        retriedLaunch = true
        retryPending = true
        mainHandler.postDelayed(retryStartup, 500L)
        return true
    }

    private fun cancelStartupRetry() {
        retryPending = false
        mainHandler.removeCallbacks(retryStartup)
    }

    override fun onPageError(message: String) {
        mainHandler.post {
            if (pageError?.kind == SessionErrorKind.SSL || retryTransientStartup()) return@post
            pageLoaded = false
            bootState = null
            hideLoadingImmediately()
            pageError = SessionFailure(SessionErrorKind.OFFLINE, message)
        }
    }

    override fun onEngineStopped() {
        if (isFinishing || isDestroyed) return
        pageLoaded = false
        bootState = null
        hideLoadingImmediately()
        pageError = SessionFailure(SessionErrorKind.ENGINE)
    }

    override fun onSslError() {
        mainHandler.post {
            cancelStartupRetry()
            pageLoaded = false
            bootState = null
            hideLoadingImmediately()
            pageError = SessionFailure(SessionErrorKind.SSL)
        }
    }

    override fun onPageStarted(url: String) {
        resetBackSequence()
        mainHandler.post {
            if (pageError?.kind == SessionErrorKind.ENGINE) return@post
            cancelStartupRetry()
            val continuingLaunch = loadingShown && loadingHomeTarget && bootState == null
            pageError = null
            pageLoaded = false
            currentPageUrl = url
            bootState = null
            nonWorkspaceDocument = false
            failureDocument = false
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
                cancelStartupRetry()
                pageLoaded = true
                val home = loadingHomeTarget && !nonWorkspaceDocument &&
                    SessionPagePolicy.isWorkspaceHome(currentPageUrl ?: initialUrlValue, expectedOrigin)
                // Pairing, host list, 403 and every other non-workspace page reveal immediately.
                if (!home) hideLoadingImmediately()
            } else {
                if (retryTransientStartup()) return@post
                pageLoaded = false
                hideLoadingImmediately()
                if (pageError == null) pageError = SessionFailure(SessionErrorKind.OFFLINE)
            }
        }
    }

    override fun onLanding(url: String) {
        if (HostUrlPolicy.isHttpUrl(url)) {
            if (url != currentPageUrl) resetBackSequence()
            currentPageUrl = url
        }
        handleLanding(url)
    }

    override fun onPageTitle(title: String?) {
        if (!SessionPagePolicy.isNonWorkspaceTitle(title)) return
        mainHandler.post {
            // Once boot.js has reported any boot state, this document is already proven to be a DSH workspace.
            if (bootState != null) return@post
            nonWorkspaceDocument = true
            failureDocument = SessionPagePolicy.isFailurePage(title)
            if (SessionPagePolicy.isRevokedTitle(title)) onAccessRevoked()
            if (pageLoaded) hideLoadingImmediately()
        }
    }

    override fun onAccessRevoked() {
        if (expectedOrigin.isNotEmpty()) store.setRevoked(expectedOrigin, true)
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
                    ),
                )
            }
            cancelStartupRetry()
            bootState = state
            when (state.stage) {
                BootStage.READY -> {
                    store.setRevoked(expectedOrigin, false)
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

    override fun launchFileChooser(intent: Intent): Boolean = filePicker.launch(intent)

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

    override val routePreference: String
        get() {
            val host = store.findByOriginOrRoute(hostOrigin.ifEmpty { expectedOrigin }) ?: return ""
            val routes = host.effectiveRoutes()
            if (routes.size < 2) return ""
            val selected = routes.firstOrNull { it.origin == host.preferredRouteOrigin } ?: return "auto"
            return if (selected.type == HostRouteType.LAN) "lan" else "public"
        }

    override fun openAppSettings(routes: Boolean): Boolean = openSettings(update = false, routes = routes)

    override fun openAppUpdate(): Boolean = openSettings(update = true)

    private fun openSettings(update: Boolean, routes: Boolean = false): Boolean {
        if (isFinishing || isDestroyed) return false
        return try {
            settingsLauncher.launch(
                Intent(this, SettingsActivity::class.java)
                    .putExtra(SettingsActivity.EXTRA_FROM_SESSION, true)
                    .putExtra(SettingsActivity.EXTRA_OPEN_UPDATE, update)
                    .putExtra(SettingsActivity.EXTRA_OPEN_ROUTES, routes)
                    .putExtra(SettingsActivity.EXTRA_HOST_ORIGIN, hostOrigin.ifEmpty { expectedOrigin })
                    .putExtra(SettingsActivity.EXTRA_ACTIVE_ORIGIN, expectedOrigin.ifEmpty { hostOrigin }),
            )
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun switchActiveRoute(rawOrigin: String?) {
        val target = rawOrigin?.let { HostUrlPolicy.normalizeHostOrigin(it) } ?: return
        if (target == expectedOrigin) return
        verifyAndSwitchToOrigin(target, isPublicFallback = false)
    }

    override fun returnToHostList(clearTask: Boolean) {
        resetBackSequence()
        // Persist that the user exited to the host list so killing and relaunching the app stays here.
        if (::store.isInitialized) store.setStayOnHostList(true)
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

    private fun retryLoad(publicOnly: Boolean = false) {
        cancelStartupRetry()
        if (pageError?.kind == SessionErrorKind.ENGINE) {
            recreate()
            return
        }
        pageError = null
        pageLoaded = false
        bootState = null
        launchStalled = false
        launchSlow = false
        lastTimedBootStage = null
        LaunchTiming.mark("launch_retry")
        val pairingLaunch = intent?.getStringExtra(EXTRA_PAIRING_URL)?.isNotBlank() == true
        if (pairingLaunch && !publicOnly) {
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
        RouteReachabilityCache.shared.invalidateHost(canonical)
        lanProbeHandle?.cancel()
        lanProbeHandle = null
        lanProbeLatch = CountDownLatch(0)
        if (publicOnly) {
            val publicTarget = currentPublicFallbackOrigin() ?: canonical
            loadRetryOrigin(publicTarget)
            return
        }
        val networkState = LaunchTiming.detectNetworkState(applicationContext)
        val candidates = alternateEntryCandidates(networkState, includeExplicitEntry = false)
        if (candidates.isEmpty()) {
            loadRetryOrigin(canonical)
            return
        }
        val latch = CountDownLatch(1)
        lanProbeLatch = latch
        lanProbeCandidates = candidates
        lanProbeTarget = candidates.firstOrNull()
        lanProbeResult = null
        val budget = if (networkState.needsVpnLanProbe()) {
            SessionLaunchPolicy.VPN_LAN_PROBE_TIMEOUT_MS
        } else {
            SessionLaunchPolicy.LAN_PROBE_TIMEOUT_MS
        }
        LaunchTiming.mark("lan_probe_start", mapOf("retry" to true, "candidates" to candidates.size))
        lanProbeScope.launch {
            val record = store.findByOriginOrRoute(canonical)
            val started = SystemClock.uptimeMillis()
            val winner = LanFastProbe.probeParallel(
                candidates = candidates,
                expectedFingerprint = record?.fingerprint,
                budgetMs = budget,
            ) { candidate ->
                lanProbeLatch === latch && authorizeEntry(candidate)
            }
            val elapsed = SystemClock.uptimeMillis() - started
            LaunchTiming.mark(
                "retry_route_authorization",
                mapOf("ok" to (winner != null), "elapsedMs" to elapsed),
            )
            if (winner != null) {
                val winnerIsLan = record?.effectiveRoutes()?.any { it.origin == winner.origin && it.type == HostRouteType.LAN } == true
                if (winnerIsLan) {
                    RouteReachabilityCache.shared.recordReachable(canonical, networkState, winner.origin)
                }
            }
            latch.countDown()
            mainHandler.post {
                if (isDestroyed || isFinishing || lanProbeLatch !== latch) return@post
                val useAlternate = winner != null
                val origin = winner?.origin ?: canonical
                if (useAlternate) useLanEntry(origin) else useCanonicalOrigin(canonical)
                currentPageUrl = initialUrlValue
                LaunchTiming.mark(
                    "retry_load",
                    mapOf("target" to if (useAlternate) "lan" else "upstream"),
                )
                engine?.loadUrl(initialUrlValue ?: "$origin/")
            }
        }
    }

    private fun loadRetryOrigin(origin: String) {
        useCanonicalOrigin(origin)
        currentPageUrl = initialUrlValue
        LaunchTiming.mark("retry_load", mapOf("target" to "upstream"))
        engine?.loadUrl(initialUrlValue ?: "$origin/")
    }

    private fun switchToHost(host: HostRecord) {
        if (host.origin == hostOrigin || host.origin == expectedOrigin) {
            retryLoad()
            return
        }
        // This is a singleTop activity. Replace its launch intent without finishing the receiver.
        nextHostOrigin = host.origin
        setIntent(Intent(this, SessionWebViewActivity::class.java).putExtra(EXTRA_ORIGIN, host.origin))
        recreate()
    }

    override fun onActionModeStarted(mode: ActionMode) {
        super.onActionModeStarted(mode)
        actionMode = mode
        resetBackSequence()
    }

    override fun onActionModeFinished(mode: ActionMode) {
        if (actionMode === mode) {
            actionMode = null
            resetBackSequence()
        }
        super.onActionModeFinished(mode)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (!hasFocus) resetBackSequence()
    }

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        // A tap between Back presses starts a new interaction, even if the user
        // has already closed the resulting panel using its own controls.
        if (event.actionMasked == MotionEvent.ACTION_UP) resetBackSequence()
        return super.dispatchTouchEvent(event)
    }

    private fun keyboardVisible(): Boolean =
        ViewCompat.getRootWindowInsets(window.decorView)?.isVisible(WindowInsetsCompat.Type.ime()) == true

    private fun handleBackPressed() {
        val active = engine
        val mode = actionMode
        val keyboard = keyboardVisible()
        if (active?.clearTextSelection() == true || mode != null || keyboard) {
            resetBackSequence()
            if (mode != null && actionMode === mode) mode.finish()
            if (keyboard) WindowCompat.getInsetsController(window, window.decorView).hide(WindowInsetsCompat.Type.ime())
            return
        }
        val pressedAt = SystemClock.elapsedRealtime()
        val previous = exitHint
        resetBackSequence()
        val epoch = backEpoch
        val hasError = pageError != null || bootState?.stage == BootStage.FAILED
        val invalidLaunch = expectedOrigin.isEmpty() || initialUrlValue == null
        val pairingPage = SessionPagePolicy.isPairingPage(currentPageUrl ?: initialUrlValue, expectedOrigin)
        if (SessionBackPolicy.returnFromFailure(active?.hasPopup() == true, failureDocument, loadingShown && loadingHomeTarget)) {
            returnToHostList(clearTask = false)
            return
        }
        if (active != null && !active.hasPopup() && !hasError && !invalidLaunch && !pairingPage) {
            if (loadingShown || nonWorkspaceDocument) {
                if (active.canGoBack()) active.goBack() else returnToHostList(clearTask = false)
                return
            }
            active.dispatchBackToWeb { result ->
                if (isDestroyed || isFinishing || epoch != backEpoch || engine !== active) return@dispatchBackToWeb
                if (loadingShown || pageError != null || bootState?.stage == BootStage.FAILED ||
                    active.hasPopup() || actionMode != null || !hasWindowFocus() || keyboardVisible()
                ) return@dispatchBackToWeb
                if (result is WebBackResult.Home && !nonWorkspaceDocument &&
                    SessionPagePolicy.isWorkspaceHome(currentPageUrl ?: initialUrlValue, expectedOrigin)
                ) {
                    executeBack(pressedAt, result, previous?.takeIf { it.home == result }?.pressedAt)
                } else if (result == WebBackResult.History && active.canGoBack()) {
                    active.goBack()
                }
            }
            return
        }
        executeBack(pressedAt)
    }

    private fun executeBack(pressedAt: Long, home: WebBackResult.Home? = null, previousPress: Long? = null) {
        val active = engine
        val hasError = pageError != null || bootState?.stage == BootStage.FAILED
        val invalidLaunch = expectedOrigin.isEmpty() || initialUrlValue == null
        val pairingPage = SessionPagePolicy.isPairingPage(currentPageUrl ?: initialUrlValue, expectedOrigin)
        val action = SessionBackPolicy.decide(
            hasPopup = active?.hasPopup() == true,
            canGoBack = active?.canGoBack() == true,
            hasErrorOverlay = hasError,
            isPairingPage = pairingPage,
            invalidLaunch = invalidLaunch,
            lastHintAtMs = previousPress,
            nowMs = pressedAt,
            confirmedHome = home != null,
        )
        when (action) {
            SessionBackAction.STAY -> Unit
            SessionBackAction.DISMISS_POPUP -> active?.dismissPopup()
            SessionBackAction.WEB_BACK -> active?.goBack()
            SessionBackAction.RETURN_TO_HOSTS -> returnToHostList(clearTask = false)
            SessionBackAction.SHOW_EXIT_HINT -> {
                exitHint = ExitHint(home ?: return, pressedAt)
                exitLabel.showHint(SessionLoadingCopy.returnToHostsHint(chineseLocale()), pressedAt)
            }
        }
    }

    private fun beginLoading(homeTarget: Boolean, restartExperience: Boolean = true) {
        cancelLoadingTimeout()
        cancelStallTimeout()
        cancelSlowHint()
        loadingHomeTarget = homeTarget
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
        val today = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
        val isColdLaunch = !processHadSessionLaunch
        processHadSessionLaunch = true
        launchFirstRun = SessionLaunchPolicy.shouldPlaySpinReveal(
            lastSpinDay = prefs.getString(KEY_LAST_SPIN_DAY, null),
            today = today,
            lastSpinVersionCode = prefs.getInt(KEY_LAST_SPIN_VERSION, -1),
            currentVersionCode = BuildConfig.VERSION_CODE,
            isColdLaunch = isColdLaunch,
            isNewHostLaunch = isNewHostLaunch,
        )
        if (launchFirstRun) {
            prefs.edit()
                .putString(KEY_LAST_SPIN_DAY, today)
                .putInt(KEY_LAST_SPIN_VERSION, BuildConfig.VERSION_CODE)
                .apply()
        }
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
        mainHandler.postDelayed(stallTimeoutRunnable, SessionLaunchPolicy.stallTimeoutMs(bootState?.stage))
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

    private fun hideLoadingImmediately() {
        val wasHomeOverlay = loadingShown && loadingHomeTarget
        cancelLoadingTimeout()
        cancelStallTimeout()
        cancelSlowHint()
        loadingShown = false
        if (wasHomeOverlay) LaunchTiming.mark("launch_overlay_hidden")
    }

    private fun chineseLocale(): Boolean =
        SessionLoadingCopy.isChinese(resources.configuration.locales[0].language)

    private fun syncSystemBarAppearance(night: Boolean = isNightMode(resources)) {
        val color = pageBackground(night).toArgb()
        window.setBackgroundDrawable(ColorDrawable(color))
        engine?.setBackgroundColor(color)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
        }
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = !night
            isAppearanceLightNavigationBars = !night
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        val systemDark = (newConfig.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        syncSystemBarAppearance(AppThemePolicy.resolveDarkTheme(AppThemeState.mode, systemDark))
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
                val hostStore = HostStore(appContext)
                val discovery = DiscoveryClient(hostStore)
                discovery.discover(origin)
                val updated = hostStore.findByOrigin(origin)
                    ?: hostOrigin.takeIf { it.isNotEmpty() }?.let { hostStore.findByOrigin(it) }
                if (updated != null) {
                    mainHandler.post {
                        if (!isDestroyed && !isFinishing) {
                            evaluateHostCompatibility(updated)
                            engine?.notifyStateChanged()
                        }
                    }
                }
            } catch (_: Exception) {
                // Discovery is best-effort and silently degrades.
            }
        }, "dsh-discovery").start()
    }

    override fun onPause() {
        resetBackSequence()
        AppUpdateManager.removeListener(sessionUpdateListener)
        NotificationMonitorService.setAppVisible(false)
        super.onPause()
        BrowserEngineFactory.cookieStore(applicationContext).flush()
        engine?.onPause()
    }

    override fun onResume() {
        super.onResume()
        syncSystemBarAppearance()
        engine?.onResume()
        AppUpdateManager.addListener(sessionUpdateListener)
        syncPendingAssetCacheClear()
        NotificationMonitorService.setAppVisible(true)
        if (::store.isInitialized) {
            val prefs = NotificationPrefs(applicationContext)
            if (prefs.getEnabled() && NotificationMonitorService.hasNotificationPermission(this)) {
                NotificationMonitorService.start(this)
            }
        }
        refreshBackgroundNotifyUi()
        if (::store.isInitialized) {
            val activeRecord = store.findByOrigin(expectedOrigin.ifEmpty { hostOrigin })
                ?: hostOrigin.takeIf { it.isNotEmpty() }?.let { store.findByOrigin(it) }
            evaluateHostCompatibility(activeRecord)
        }
        checkForUpdatesSilently(force = false)
    }

    private fun syncPendingAssetCacheClear() {
        val origin = expectedOrigin
        if (origin.isEmpty() || !AppCacheState.needsSwCacheClear(applicationContext, origin)) return
        val epoch = AppCacheState.currentEpoch(applicationContext)
        engine?.clearAssetCaches { ok ->
            if (ok) AppCacheState.markSwCacheCleared(applicationContext, origin, epoch)
        }
    }

    private fun evaluateHostCompatibility(record: HostRecord?) {
        val eval = AppCompatibilityPolicy.evaluate(
            installedVersion = BuildConfig.VERSION_NAME,
            minAppVersion = record?.minAppVersion,
            recommendedAppVersion = record?.recommendedAppVersion,
        )
        when (eval.level) {
            AppCompatibilityPolicy.CompatibilityLevel.UPDATE_REQUIRED -> {
                requiredUpdateVersion = eval.minAppVersion
                updateSuggestedByHost = true
                if (!hostLinkedUpdateChecked) {
                    hostLinkedUpdateChecked = true
                    checkForUpdatesSilently(force = true)
                }
            }
            AppCompatibilityPolicy.CompatibilityLevel.UPDATE_RECOMMENDED -> {
                requiredUpdateVersion = null
                updateSuggestedByHost = true
                if (!hostLinkedUpdateChecked) {
                    hostLinkedUpdateChecked = true
                    checkForUpdatesSilently(force = true)
                }
            }
            AppCompatibilityPolicy.CompatibilityLevel.COMPATIBLE -> {
                requiredUpdateVersion = null
            }
        }
    }

    private fun checkForUpdatesSilently(force: Boolean = false) {
        if ((!force && autoUpdateChecked) || BuildConfig.DEBUG) return
        autoUpdateChecked = true
        AppUpdateManager.checkForUpdates(this, manual = false, preferredOrigin = expectedOrigin.ifEmpty { hostOrigin }, force = force)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        // A relaunch can restore the original singleTop intent. Never persist a pairing URL here.
        nextHostOrigin?.let { outState.putString(STATE_NEXT_HOST, it) }
    }

    override fun onDestroy() {
        mainHandler.removeCallbacksAndMessages(null)
        lanProbeHandle?.cancel()
        lanProbeHandle = null
        lanProbeScope.cancel()
        engine?.destroy()
        engine = null
        super.onDestroy()
    }

    companion object {
        private const val STATE_NEXT_HOST = "next_host"
        const val EXTRA_PAIRING_URL = "pairing_url"
        const val EXTRA_ORIGIN = "origin"
        const val EXTRA_ENTRY_ORIGIN = "entry_origin"
        const val EXTRA_NEW_HOST = "new_host"
        const val EXTRA_FROM_NOTIFICATION = "from_notification"
        private const val DISCOVERY_THROTTLE_MS = 3000L
        private const val LAUNCH_PREFS = "dsh_carry_launch"
        private const val KEY_LAST_SPIN_DAY = "last_spin_day"
        private const val KEY_LAST_SPIN_VERSION = "last_spin_version"
        // Tracks whether this OS process has already opened a session (distinguishes cold launch).
        private var processHadSessionLaunch = false
    }
}

@Composable
private fun SessionActionBanner(
    title: String,
    actionLabel: String,
    onAction: () -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surface,
        tonalElevation = 2.dp,
        shadowElevation = 4.dp,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
    ) {
        Row(
            modifier = Modifier.padding(start = 14.dp, end = 6.dp, top = 8.dp, bottom = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                text = title,
                modifier = Modifier.weight(1f),
                fontSize = 13.sp,
                lineHeight = 18.sp,
                fontWeight = FontWeight.Medium,
                color = MaterialTheme.colorScheme.onSurface,
            )
            TextButton(
                onClick = onAction,
                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
            ) {
                Text(
                    text = actionLabel,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
            TextButton(
                onClick = onDismiss,
                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 4.dp),
            ) {
                Text(
                    text = stringResource(R.string.update_later_action),
                    fontSize = 13.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

@Composable
private fun SessionUpdateBanner(
    versionName: String,
    hostTriggered: Boolean = false,
    chinese: Boolean,
    onUpdate: () -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val label = when {
        hostTriggered && chinese -> "电脑插件已升级 · v$versionName"
        hostTriggered -> "Host updated · v$versionName"
        chinese -> "发现新版本 v$versionName"
        else -> "Update v$versionName available"
    }
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surface,
        tonalElevation = 2.dp,
        shadowElevation = 4.dp,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
    ) {
        Row(
            modifier = Modifier.padding(start = 14.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                text = label,
                modifier = Modifier.weight(1f),
                fontSize = 13.sp,
                fontWeight = FontWeight.Medium,
                color = MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            TextButton(
                onClick = onUpdate,
                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
            ) {
                Text(
                    text = if (chinese) "去更新" else "Update",
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
            TextButton(
                onClick = onDismiss,
                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 4.dp),
            ) {
                Text(
                    text = stringResource(R.string.update_later_action),
                    fontSize = 13.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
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
        SessionErrorKind.ENGINE -> ErrorOverlay(
            title = stringResource(R.string.session_error_title),
            message = stringResource(R.string.session_engine_error),
            onRetry = onRetry,
            onBack = onBack,
        )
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
