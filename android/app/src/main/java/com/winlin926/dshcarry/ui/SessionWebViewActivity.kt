package com.winlin926.dshcarry.ui

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.drawable.ColorDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.ActionMode
import android.view.Choreographer
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.stringResource
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.winlin926.dshcarry.BuildConfig
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.data.AppCacheState
import com.winlin926.dshcarry.data.AppThemePolicy
import com.winlin926.dshcarry.data.AppThemeState
import com.winlin926.dshcarry.data.CachedShellLaunchPolicy
import com.winlin926.dshcarry.data.HostStore
import com.winlin926.dshcarry.engine.BlobDownloads
import com.winlin926.dshcarry.engine.BootStage
import com.winlin926.dshcarry.engine.EngineSchemes
import com.winlin926.dshcarry.engine.GeckoRuntimeHolder
import com.winlin926.dshcarry.engine.LaunchTiming
import com.winlin926.dshcarry.engine.NetworkState
import com.winlin926.dshcarry.engine.ParkedSession
import com.winlin926.dshcarry.engine.SessionBootState
import com.winlin926.dshcarry.engine.GeckoSessionEngine
import com.winlin926.dshcarry.engine.WebBackResult
import com.winlin926.dshcarry.data.ProtectedStorage
import com.winlin926.dshcarry.model.ConnectionMode
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRoute
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.net.RouteAccess
import com.winlin926.dshcarry.net.HostUrlPolicy
import com.winlin926.dshcarry.net.LanFastProbe
import com.winlin926.dshcarry.net.ProbeResult
import com.winlin926.dshcarry.ui.SessionPageState.Delay
import com.winlin926.dshcarry.net.RouteReachabilityCache
import com.winlin926.dshcarry.notify.NotificationMonitorService
import com.winlin926.dshcarry.notify.NotificationPrefs
import com.winlin926.dshcarry.update.AppCompatibilityPolicy
import com.winlin926.dshcarry.update.AppUpdateManager
import com.winlin926.dshcarry.update.AppUpdatePhase
import com.winlin926.dshcarry.update.AppUpdateSnapshot
import com.winlin926.dshcarry.update.AppUpdateStore
import com.winlin926.dshcarry.update.ManualCheckOutcome
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.async
import kotlinx.coroutines.isActive
import kotlinx.coroutines.job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.Deferred
import org.json.JSONObject

/** Main session lifecycle and GeckoView callbacks. */
class SessionWebViewActivity : ComponentActivity() {
    private lateinit var store: HostStore
    private val storage by lazy { ProtectedStorage(applicationContext) }
    private val connection by lazy { HostConnection(hostOrigin, store, storage) }
    private val checkpoint by lazy { SessionCheckpoint(store, storage) }
    private var pauseGeneration = 0
    internal var expectedOrigin: String = ""
        private set
    internal val activeOrigin get() = engine?.transport?.origin ?: expectedOrigin
    private var hostOrigin: String = ""
    private var initialUrlValue: String? = null
    internal val initialUrl: String
        get() = initialUrlValue.orEmpty()
    internal val appVersion: String
        get() = BuildConfig.VERSION_NAME

    private var invalidLaunchMessage: String? = null
    private var invalidLaunchKind: SessionErrorKind = SessionErrorKind.GENERIC
    private var deletedNotificationLaunch = false
    private var requestedEntryOrigin: String? = null
    private var engine: GeckoSessionEngine? = null
    private var launchValid by mutableStateOf(false)
    internal var cachedShellOrigin: String? = null
        private set
    private var pendingLaunchTransport: Pair<String, Int>? = null
    private var rootContainer: FrameLayout? = null
    private var coldEnginePending = false
    private var coldEngineScheduled = false
    private val snapshots by lazy {
        SessionSnapshotController(
            appContext = applicationContext,
            mainHandler = mainHandler,
            scope = sessionScope,
            currentDark = { isNightMode(resources) },
            currentPortrait = { isPortrait(resources) },
            isAlive = { !isDestroyed && !isFinishing },
            isLoading = { loadingShown },
            isReadyDocumentOnly = { page.loaded && bootState == null },
            onSafetyReveal = ::hideLoadingImmediately,
            onCoverSettled = { if (coldEnginePending) scheduleColdEngineAfterNextFrame() },
        )
    }
    private var page by mutableStateOf<SessionPageState>(SessionPageState.Idle)
    private val loading get() = page as? SessionPageState.Loading
    private val pageError get() = (page as? SessionPageState.Failed)?.failure
    private val bootState get() = page.boot
    private val loadingShown get() = loading != null
    private var currentPageUrl by mutableStateOf<String?>(null)
    private var launchAttempt by mutableStateOf(0)
    private var reconnectingPage by mutableStateOf(false)
    private var launchFirstRun by mutableStateOf(false)
    private var launchModeResolved = false
    private var isNewHostLaunch = false
    private var visitPending = false
    private val tryingNewAddress get() = isNewHostLaunch && visitPending
    private var landingPage by mutableStateOf<SessionPagePolicy.Landing?>(null)
    private var failureDocumentKind by mutableStateOf(SessionErrorKind.OFFLINE)
    private val nonWorkspaceDocument get() = landingPage != null
    private val failureDocument get() = landingPage == SessionPagePolicy.Landing.FAILURE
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
    internal var availableAppVersion = ""
        private set
    private var requiredUpdateVersion by mutableStateOf<String?>(null)
    private var updateSnapshot by mutableStateOf(AppUpdateManager.currentSnapshot())
    private var showUpdateSheet by mutableStateOf(false)
    private var recommendedUpdateHost by mutableStateOf(false)
    private var pendingTargetOrigin: String? = null
    private var pendingTargetName: String? = null
    private var lastTimedBootStage: BootStage? = null
    private var entryProbe: Deferred<HostConnection.Entry>? = null
    private var pairingCheck: Job? = null
    @Volatile private var networkSwitchEpoch = 0
    private val routeConfirmation = RouteSwitchConfirmation()
    private var restoreSeq = 0
    private val sessionScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private var foreground by mutableStateOf(false)
    private var directLatencyMs by mutableStateOf<Long?>(null)
    private var directReady = false
    private var routePicker by mutableStateOf<HostRecord?>(null)
    private val routeProbes = RouteProbes()
    private var routeCheck: Job? = null
    private var vpnProbe: Deferred<ProbeResult>? = null
    private val compareEntries = Runnable { compareRoutes() }

    private fun canCompareRoutes() = foreground && page.loaded && !loadingShown && !checkpoint.pending && !routeConfirmation.armed &&
        pageError == null && !nonWorkspaceDocument && !isDestroyed && !isFinishing

    private fun cancelRouteCheck() {
        mainHandler.removeCallbacks(compareEntries)
        engine?.transport?.cancel()
        routeCheck?.cancel()
        routeCheck = null
    }

    private fun scheduleRouteCheck(delayMs: Long) {
        cancelRouteCheck()
        if (canCompareRoutes()) mainHandler.postDelayed(compareEntries, delayMs)
    }

    private fun compareRoutes(changed: NetworkState? = null, initialProbe: Deferred<ProbeResult>? = null) {
        if (!canCompareRoutes()) return
        val active = activeOrigin
        val record = store.findByOriginOrRoute(hostOrigin.ifEmpty { active }) ?: return
        if (record.fingerprint.isNullOrBlank() || store.isRevoked(active)) return
        val network = changed ?: LaunchTiming.detectNetworkState(applicationContext)
        if (network.physical == "none" || !record.allows(active)) return
        val lostLan = ConnectionPolicy.isLanOrigin(record, active) && network.shouldPauseLan()
        val lostTab = engine?.transport?.lost == true
        val targets = ConnectionPolicy.alternateEntries(
            record, active, network, null, null, store::isRevoked, store.hostsByOrigin()::get,
        ) + if (lostTab && !lostLan) listOf(active) else emptyList()
        if (targets.isEmpty()) return
        scheduleRouteCheck(30_000L)
        val epoch = networkSwitchEpoch
        routeCheck = sessionScope.launch {
            val check = coroutineContext.job
            val choice = ConnectionPolicy.chooseForSession(
                active, targets, record::fingerprintFor,
                directLatency = { directLatencyMs },
                prepare = {
                    if (isActive && epoch == networkSwitchEpoch) connection.prepare(it, record)
                    else RouteAccess.AuthCheckResult.TRANSIENT_ERROR
                },
                activeUnavailable = lostLan || lostTab,
                initialProbe = initialProbe,
            ) ?: return@launch
            mainHandler.post {
                fun current(): Boolean {
                    if (routeCheck !== check || epoch != networkSwitchEpoch || active != activeOrigin || !canCompareRoutes()) return false
                    if (store.isRevoked(active) || !connection.stillPaired(record, choice.origin, false)) return false
                    // The page can switch to WebRTC while authorization or draft inspection is in flight.
                    val direct = directLatencyMs ?: return true
                    return choice.reason == ConnectionPolicy.Reason.FASTER && ConnectionPolicy.worthNavigating(direct, choice.latencyMs)
                }
                if (!current()) return@post
                when (choice.reason) {
                    ConnectionPolicy.Reason.NEEDS_PAIRING -> LaunchTiming.mark("alternate_entry_unauthorized")
                    ConnectionPolicy.Reason.FASTER, ConnectionPolicy.Reason.FAILOVER -> switchAuthorizedRoute(
                        choice.origin,
                        optimization = choice.reason == ConnectionPolicy.Reason.FASTER,
                        current = ::current,
                    )
                }
            }
        }
    }

    private val loadingTimeoutRunnable = Runnable {
        if (bootState == null && handleRouteSwitchInterrupted()) return@Runnable
        showDelay(Delay.STALLED, if (bootState == null) "legacy_timeout" else "active_timeout")
    }
    private val stallTimeoutRunnable = Runnable { showDelay(Delay.STALLED, "no_progress") }
    private val slowHintRunnable = Runnable { showDelay(Delay.SLOW) }

    private fun showDelay(delay: Delay, reason: String? = null) {
        if (isDestroyed) return
        val current = loading ?: return
        val next = current.delayed(delay)
        if (next == current) return
        page = next
        if (reason == null) LaunchTiming.mark("launch_slow_hint") else {
            mainHandler.removeCallbacks(slowHintRunnable)
            LaunchTiming.mark("launch_stalled", mapOf("reason" to reason))
        }
    }

    private enum class StartupRetry { AVAILABLE, PENDING, USED }
    private var startupRetry = StartupRetry.AVAILABLE
    private val retryStartup = Runnable {
        if (startupRetry == StartupRetry.PENDING && !isFinishing && !isDestroyed && loadingShown && pageError == null) retryLoad()
    }
    private val sessionUpdateListener: (AppUpdateSnapshot) -> Unit = { snapshot ->
        if (!isDestroyed) {
            updateSnapshot = snapshot
            if (snapshot.phase is AppUpdatePhase.Idle) showUpdateSheet = false
            val candidate = when (val phase = snapshot.phase) {
                is AppUpdatePhase.Available -> phase.manifest
                is AppUpdatePhase.ReadyToInstall -> phase.manifest
                else -> null
            }
            val unskipped = candidate?.takeIf {
                !BuildConfig.DEBUG && !AppUpdateStore(applicationContext).isSkippedForAutoCheck(it.versionCode)
            }
            val version = unskipped?.versionName.orEmpty()
            if (version != availableAppVersion) {
                availableAppVersion = version
                engine?.notifyStateChanged()
            }
            maybeAutoPresentRecommendedUpdate(snapshot)
        }
    }
    private val filePicker = SessionFilePicker(this) { code, data -> engine?.deliverFileChooserResult(code, data) }
    private val blobDownloads = BlobDownloads(this)
    private val notificationPermissionLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        onNotificationPermissionResult(granted)
    }
    private val panelLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        syncSystemBarAppearance()
        refreshBackgroundNotifyUi()
        if (result.resultCode != RESULT_OK) return@registerForActivityResult
        val selection = result.data ?: return@registerForActivityResult
        when (selection.action) {
            HostPickerActivity.ACTION_CURRENT_HOST -> {
                // The launch picker doubles as a retry. Never reload a session that has since opened.
                if (loading?.delay == Delay.STALLED || bootState?.stage == BootStage.FAILED) retryLoad()
            }
            HostPickerActivity.ACTION_HOST_REMOVED -> returnToHostList()
            HostPickerActivity.ACTION_SWITCH_ROUTE -> {
                changeConnectionMode(ConnectionMode.fromWire(selection.getStringExtra(HostPickerActivity.EXTRA_CONNECTION_MODE)))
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
            // Switching from the picker recreates the Activity before a new address has opened.
            if (!savedInstanceState.getBoolean(STATE_NEW_ADDRESS) && store.findByOrigin(restored) == null) {
                returnToHostList()
                return
            }
            setIntent(Intent(this, SessionWebViewActivity::class.java).putExtra(EXTRA_ORIGIN, restored))
        }
        parseLaunchIntent(intent)
        if (deletedNotificationLaunch) {
            returnToHostList()
            return
        }
        LaunchTiming.beginSession()
        currentPageUrl = initialUrlValue
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                handleBackPressed()
            }
        })
        val validLaunch = expectedOrigin.isNotEmpty() && initialUrlValue != null
        launchValid = validLaunch
        val savedHost = if (validLaunch && !isNewHostLaunch && !intent.hasExtra(EXTRA_PAIRING_URL)) {
            store.findByOrigin(hostOrigin)
        } else null
        val retained = ParkedSession.take(savedHost, store)
        val deferColdGecko = validLaunch && retained == null && !GeckoRuntimeHolder.isRuntimeInitialized()
        if (validLaunch) {
            if (retained != null) {
                expectedOrigin = retained.origin
                initialUrlValue = retained.url
                currentPageUrl = retained.url
                cachedShellOrigin = null
                page = SessionPageState.Visible(true, SessionBootState(BootStage.READY))
                workspaceOpened()
            } else {
                cachedShellOrigin = resolveCachedShellOrigin(savedHost)
                cachedShellOrigin?.let { canonical ->
                    expectedOrigin = canonical
                    initialUrlValue = "$canonical/"
                    currentPageUrl = initialUrlValue
                }
                val homeTarget = SessionPagePolicy.isWorkspaceHome(initialUrlValue, expectedOrigin)
                beginLoading(homeTarget)
                if (homeTarget && savedHost != null && !intent.hasExtra(EXTRA_PAIRING_URL) &&
                    !store.isRevoked(savedHost.origin)
                ) {
                    snapshots.beginLoad(savedHost.id)
                }
                startEntryProbe(savedHost)
                if (!deferColdGecko) {
                    LaunchTiming.mark("gecko_init_trigger")
                    GeckoRuntimeHolder.getOrCreate(this)
                } else {
                    coldEnginePending = true
                }
            }
        }
        val root = FrameLayout(this)
        rootContainer = root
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
        if (validLaunch && !deferColdGecko) {
            val browser = GeckoSessionEngine(this, pageBackground(isNightMode(resources)).toArgb(), blobDownloads, retained)
            engine = browser
            root.addView(browser.view, MATCH_PARENT, MATCH_PARENT)
        }
        val overlays = ComposeView(this)
        overlays.setContent { SessionOverlays(overlays) }
        root.addView(overlays, MATCH_PARENT, MATCH_PARENT)
        exitLabel = BackHintView(root)
        setContentView(root)
        if (validLaunch && retained == null) {
            if (deferColdGecko) {
                if (!snapshots.isLoadingCover) scheduleColdEngineAfterNextFrame()
            } else {
                engine?.loadInitial()
            }
        }
    }

    private fun isPortrait(res: android.content.res.Resources = resources): Boolean =
        res.configuration.orientation != Configuration.ORIENTATION_LANDSCAPE

    private fun resolveCachedShellOrigin(savedHost: HostRecord?): String? {
        if (savedHost == null || isNewHostLaunch || intent.hasExtra(EXTRA_PAIRING_URL)) return null
        return CachedShellLaunchPolicy.canonicalOrigin(
            host = savedHost,
            isRevoked = store::isRevoked,
            hasCachedShell = { AppCacheState.hasCachedShell(applicationContext, it) },
        )
    }

    private fun scheduleColdEngineAfterNextFrame() {
        if (!coldEnginePending || coldEngineScheduled || engine != null || !launchValid || isFinishing || isDestroyed) return
        coldEngineScheduled = true
        Choreographer.getInstance().postFrameCallback {
            mainHandler.post { attachColdEngineIfNeeded(startInitialLoad = true) }
        }
    }

    private fun attachColdEngineIfNeeded(startInitialLoad: Boolean) {
        if (!coldEnginePending || engine != null || !launchValid || isFinishing || isDestroyed) return
        coldEnginePending = false
        coldEngineScheduled = false
        val root = rootContainer ?: return
        LaunchTiming.mark("gecko_init_trigger")
        GeckoRuntimeHolder.getOrCreate(this)
        val browser = GeckoSessionEngine(this, pageBackground(isNightMode(resources)).toArgb(), blobDownloads, null)
        engine = browser
        root.addView(browser.view, 0, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        if (foreground) browser.onResume() else browser.onPause()
        if (startInitialLoad) browser.loadInitial()
    }

    @Composable
    private fun SessionOverlays(overlays: ComposeView) {
        val validLaunch = launchValid
        val requiredVersion = requiredUpdateVersion?.takeIf { validLaunch && pageError == null }
        val launch = validLaunch && loading?.home == true && requiredVersion == null
        val failureFallback = validLaunch && failureDocument && !loadingShown && pageError == null && requiredVersion == null
        val updatePhase = updateSnapshot.phase
        val updateSheetActive = validLaunch && pageError == null && updatePhase !is AppUpdatePhase.Idle &&
            (requiredVersion != null || (!loadingShown && showUpdateSheet))
        val blocking = !validLaunch || pageError != null || launch || requiredVersion != null || failureFallback || updateSheetActive
        val fading = snapshots.fading
        val overlayVisible = blocking || fading != null
        DisposableEffect(updateSheetActive, foreground) {
            if (foreground && updateSheetActive) {
                AppUpdateManager.attachForegroundUi(this@SessionWebViewActivity) {
                    if (!isDestroyed && !isFinishing) showUpdateSheet = true
                }
            } else {
                AppUpdateManager.detachForegroundUi(this@SessionWebViewActivity)
            }
            onDispose { AppUpdateManager.detachForegroundUi(this@SessionWebViewActivity) }
        }
        SideEffect {
            overlays.visibility = if (overlayVisible) View.VISIBLE else View.GONE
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
        routePicker?.let { record ->
            if (!blocking) {
                SessionRouteDialog(
                    host = record,
                    activeOrigin = activeOrigin,
                    directActive = directLatencyMs != null,
                    probes = routeProbes,
                    onReprobe = { checkRoutes(record) },
                    onDismiss = ::dismissRoutes,
                    onPick = { mode ->
                        dismissRoutes()
                        if (mode != record.mode) changeConnectionMode(mode)
                    },
                )
            }
        }
        if (!overlayVisible) return
        DshOverlayTheme {
            if (!blocking && fading != null) {
                val alpha = remember(fading) { Animatable(1f) }
                LaunchedEffect(fading) {
                    alpha.animateTo(
                        0f,
                        tween(durationMillis = SessionSnapshotController.SNAPSHOT_FADE_MS, easing = FastOutSlowInEasing),
                    )
                    snapshots.onFadeComplete(fading)
                }
                SessionSnapshotOverlay(
                    bitmap = fading,
                    blockTouches = false,
                    modifier = Modifier.graphicsLayer { this.alpha = alpha.value },
                )
                return@DshOverlayTheme
            }
            val chinese = SessionLoadingCopy.isChinese(LocalConfiguration.current.locales[0].language)
            if (validLaunch) {
                pageError?.let { failure ->
                    SessionFailureOverlay(
                        failure = failure,
                        expectedOrigin = expectedOrigin,
                        onRetry = { retryLoad() },
                        onBack = { returnToHostList() },
                    )
                }
            } else {
                SessionFailureOverlay(
                    failure = SessionFailure(invalidLaunchKind, invalidLaunchMessage),
                    expectedOrigin = expectedOrigin,
                    onRetry = null,
                    onBack = { returnToHostList() },
                )
            }
            if (failureFallback) {
                SessionFailureOverlay(
                    failure = SessionFailure(failureDocumentKind),
                    expectedOrigin = expectedOrigin,
                    onRetry = { retryLoad() },
                    onBack = { returnToHostList() },
                )
            }
            if (requiredVersion != null && updatePhase is AppUpdatePhase.Idle) {
                ErrorOverlay(
                    title = stringResource(R.string.update_required_title),
                    message = stringResource(
                        R.string.update_required_message,
                        displayVersion(BuildConfig.VERSION_NAME),
                        displayVersion(requiredVersion),
                    ),
                    retryLabel = stringResource(R.string.update_required_action),
                    backLabel = stringResource(R.string.update_switch_host_action),
                    iconRes = R.drawable.ic_update,
                    tone = ErrorOverlayTone.WARN,
                    onRetry = ::openInAppUpdate,
                    onBack = ::returnToHostList,
                )
            }
            if (updateSheetActive) {
                ActivityUpdateSheet(
                    activity = this@SessionWebViewActivity,
                    phase = updatePhase,
                    preferredOrigin = activeOrigin.ifEmpty { hostOrigin },
                    onDismiss = ::dismissUpdateSheet,
                    required = requiredVersion != null,
                    requiredMinVersion = requiredVersion,
                    onSwitchHost = ::returnToHostList,
                )
            }
            val cover = snapshots.cover
            val showSnapshot = launch && cover !is SnapshotCoverState.None &&
                loading?.delay != Delay.STALLED && bootState?.stage != BootStage.FAILED
            if (showSnapshot) {
                when (cover) {
                    is SnapshotCoverState.Ready -> SessionSnapshotOverlay(bitmap = cover.bitmap, blockTouches = true)
                    SnapshotCoverState.Loading -> Box(Modifier.fillMaxSize().background(dshPageBackground()))
                    SnapshotCoverState.None -> Unit
                }
            } else if (launch) {
                key(launchAttempt) {
                    SessionLaunchExperience(
                        firstRun = launchFirstRun,
                        chinese = chinese,
                        bootState = bootState,
                        stalled = loading?.delay == Delay.STALLED,
                        slow = loading?.delay == Delay.SLOW,
                        onRetry = { retryLoad() },
                        onOpenHostList = ::pickHost,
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
        page = SessionPageState.Idle
        landingPage = null
        failureDocumentKind = SessionErrorKind.OFFLINE
        isNewHostLaunch = false
        visitPending = false
        if (!store.isReadable()) {
            invalidLaunchMessage = getString(R.string.hostlist_error_read_failed)
            return
        }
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
                    hostOrigin = intent.getStringExtra(EXTRA_HOST_ORIGIN)
                        ?.let { HostUrlPolicy.normalizeHostOrigin(it) } ?: link.origin
                    expectedOrigin = link.origin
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
                    isNewHostLaunch = existing == null
                    visitPending = !fromNotification
                }
            }
            else -> invalidLaunchMessage = getString(R.string.session_error_missing_address)
        }
    }

    private fun startEntryProbe(savedHost: HostRecord?) {
        ++networkSwitchEpoch
        pendingLaunchTransport = null
        entryProbe?.cancel()
        entryProbe = null
        cancelWorkspaceResume()
        if (loading?.home != true || savedHost == null || intent.hasExtra(EXTRA_PAIRING_URL)) return
        val network = LaunchTiming.detectNetworkState(applicationContext)
        val requested = requestedEntryOrigin
        val probe = sessionScope.async { connection.open(network, requested) }
        entryProbe = probe
        if (!routeConfirmation.armed) {
            checkpoint.prepare(sessionScope, savedHost, probe, connection, cachedShellOrigin, ::restoreWorkspace)
        }
    }

    internal fun resolveEntry(onResolved: (String?) -> Unit) {
        val pending = entryProbe ?: return onResolved(null)
        sessionScope.launch(Dispatchers.Main.immediate) {
            val entry = pending.await()
            if (entryProbe !== pending || isFinishing || isDestroyed) return@launch
            entryProbe = null
            if (entry.rejected != null) LaunchTiming.mark("alternate_entry_unauthorized")
            onResolved(entry.selected)
        }
    }

    /** The canonical origin is just another candidate. Never use it as an unrestricted fallback. */
    internal fun selectEntry(selected: String?, cachedShell: Boolean = false): Boolean {
        if (intent.hasExtra(EXTRA_PAIRING_URL)) return true
        val record = store.findByOrigin(hostOrigin)
        val origin = selected ?: hostOrigin
        // An unsaved address can only try the exact entry the user supplied.
        val allowed = record?.allows(origin) ?: (tryingNewAddress && origin == hostOrigin)
        if (!allowed || store.isRevoked(origin)) {
            failPage(SessionFailure(SessionErrorKind.OFFLINE, getString(R.string.connection_unavailable)))
            return false
        }
        if (!cachedShell && ConnectionPolicy.isLanOrigin(record, origin) &&
            LaunchTiming.detectNetworkState(applicationContext).shouldPauseLan()
        ) {
            failPage(SessionFailure(SessionErrorKind.OFFLINE, getString(R.string.connection_unavailable)))
            return false
        }
        useAlternateEntry(origin)
        currentPageUrl = initialUrlValue
        return true
    }

    internal fun onShellCached(origin: String) {
        if (isFinishing || isDestroyed || origin != expectedOrigin || store.isRevoked(origin)) return
        AppCacheState.markShellCached(applicationContext, origin)
    }

    internal fun onParallelRouteResolved(selected: String?) {
        if (isFinishing || isDestroyed) return
        val target = selected?.let { HostUrlPolicy.normalizeHostOrigin(it) }
        if (target == null || target == expectedOrigin || target == activeOrigin) {
            pendingLaunchTransport = null
            return
        }
        val epoch = networkSwitchEpoch
        if (engine?.transport?.fingerprint != null) {
            pendingLaunchTransport = null
            attachLaunchTransport(target, epoch)
        } else {
            pendingLaunchTransport = target to epoch
        }
    }

    internal fun onWorkspaceTransportReady() {
        if (isFinishing || isDestroyed) return
        val pending = pendingLaunchTransport ?: return
        pendingLaunchTransport = null
        attachLaunchTransport(pending.first, pending.second)
    }

    private fun attachLaunchTransport(target: String, epoch: Int) {
        if (isFinishing || isDestroyed || epoch != networkSwitchEpoch || target == activeOrigin) return
        val record = store.findByOrigin(hostOrigin) ?: return
        if (!record.allows(target) || store.isRevoked(expectedOrigin) || store.isRevoked(target)) return
        if (ConnectionPolicy.isLanOrigin(record, target) &&
            LaunchTiming.detectNetworkState(applicationContext).shouldPauseLan()
        ) return
        moveLiveEntry(
            target = target,
            current = {
                !isFinishing && !isDestroyed && epoch == networkSwitchEpoch && target != activeOrigin &&
                    !store.isRevoked(expectedOrigin) && !store.isRevoked(target)
            },
            record = record,
        )
    }

    private fun useAlternateEntry(origin: String) {
        val normalized = HostUrlPolicy.normalizeHostOrigin(origin) ?: return
        if (normalized == expectedOrigin) return
        expectedOrigin = normalized
        initialUrlValue = "$normalized/"
        LaunchTiming.mark("alternate_entry_selected")
        GeckoRuntimeHolder.trackOriginCookies(normalized)
    }

    private fun currentPublicFallbackOrigin(): String? {
        val canonical = hostOrigin.ifEmpty { expectedOrigin }
        val record = store.findByOriginOrRoute(canonical) ?: return null
        return ConnectionPolicy.publicFallbackOrigin(
            record = record,
            activeOrigin = activeOrigin,
            isRevoked = store::isRevoked,
        )
    }

    internal val isLanEntry: Boolean
        get() = ConnectionPolicy.isLanOrigin(store.findByOrigin(hostOrigin), activeOrigin)

    internal val canReturnToPublic: Boolean
        get() = currentPublicFallbackOrigin() != null

    internal fun confirmPublicEntry() {
        if (isFinishing || isDestroyed) return
        val target = currentPublicFallbackOrigin() ?: return
        verifyAndSwitchToOrigin(target)
    }

    internal fun onNetworkStateChanged(state: NetworkState) {
        if (isFinishing || isDestroyed) return
        val epoch = ++networkSwitchEpoch
        pendingLaunchTransport = null
        cancelRouteCheck()
        vpnProbe?.cancel()
        vpnProbe = null
        val cache = RouteReachabilityCache.shared
        cache.invalidateHost(hostOrigin)
        directLatencyMs = null
        directReady = false
        routePicker?.let { checkRoutes(it) }
        val active = activeOrigin
        val host = if (state.needsVpnLanProbe()) store.findByOrigin(hostOrigin) else null
        if (host != null && host.allows(active) && ConnectionPolicy.isLanOrigin(host, active)) {
            // The bridge and the route comparison share one LAN measurement.
            val probe = sessionScope.async { LanFastProbe.probe(active, ConnectionPolicy.VPN_LAN_PROBE_MS) }
            vpnProbe = probe
            sessionScope.launch(Dispatchers.Main.immediate) {
                val reachable = probe.await().matches(host.fingerprintFor(active))
                if (epoch != networkSwitchEpoch || activeOrigin != active || isFinishing || isDestroyed) return@launch
                if (reachable) cache.recordReachable(hostOrigin, state, active)
                else cache.recordUnreachable(hostOrigin, state)
                LaunchTiming.mark("vpn_lan_probe", mapOf("lanReachable" to reachable))
                engine?.deliverNetworkChange(state, reachable)
            }
        } else engine?.deliverNetworkChange(state)
        if (state.physical != "none") compareRoutes(state, vpnProbe)
    }

    private fun nextRestoreId(): String = "restore-${++restoreSeq}"

    internal fun onPageStateRestoreResult(result: PageStateRestoreResult) {
        if (isFinishing || isDestroyed) return
        if (result.id == "checkpoint") {
            val restored = result.ok && result.workspace
            checkpoint.complete(restored)
            LaunchTiming.mark("checkpoint_restore", mapOf("ok" to restored))
            scheduleRouteCheck(500L)
            return
        }
        val carriedDraft = !routeConfirmation.restoreFor(expectedOrigin)?.snapshot?.draftText.isNullOrEmpty()
        val outcome = routeConfirmation.onRestoreResult(
            result = result,
            canGoBack = canRollbackRoute(),
            activeOrigin = expectedOrigin,
            nextId = ::nextRestoreId,
        )
        when (outcome) {
            is RouteSwitchConfirmation.Outcome.Confirmed -> {
                if (carriedDraft) checkpoint.switchConfirmed()
                LaunchTiming.mark("route_switch_confirmed")
                scheduleRouteCheck(30_000L)
            }
            is RouteSwitchConfirmation.Outcome.RollBack -> {
                LaunchTiming.mark("route_switch_unconfirmed", mapOf("ok" to false))
                performRouteRollback(outcome)
            }
            is RouteSwitchConfirmation.Outcome.Stay -> {
                LaunchTiming.mark("route_restore_unconfirmed")
                if (result.workspace) restoreWorkspace()
            }
            is RouteSwitchConfirmation.Outcome.OriginalRestored -> {
                if (outcome.restored && carriedDraft) checkpoint.switchConfirmed()
                LaunchTiming.mark("route_restore_rollback_result", mapOf("ok" to outcome.restored))
                scheduleRouteCheck(30_000L)
            }
            RouteSwitchConfirmation.Outcome.None -> Unit
        }
    }

    /**
     * A load error, SSL failure, non-workspace page or restore timeout interrupted the pending switch.
     * Returns true when the original page was re-armed and history navigation was started.
     */
    private fun handleRouteSwitchInterrupted(): Boolean {
        if (routeConfirmation.pending == null) return false
        val outcome = routeConfirmation.onInterrupted(
            activeOrigin = expectedOrigin,
            canGoBack = canRollbackRoute(),
            nextId = ::nextRestoreId,
        )
        return when (outcome) {
            is RouteSwitchConfirmation.Outcome.RollBack -> {
                LaunchTiming.mark("route_switch_unconfirmed", mapOf("ok" to false))
                performRouteRollback(outcome)
                true
            }
            else -> false
        }
    }

    private fun canRollbackRoute(): Boolean {
        val from = routeConfirmation.pending?.fromOrigin ?: return false
        val record = store.findByOrigin(hostOrigin) ?: return false
        if (engine?.canGoBack() != true || !record.allows(from) || store.isRevoked(from)) return false
        return !ConnectionPolicy.isLanOrigin(record, from) || !LaunchTiming.detectNetworkState(applicationContext).shouldPauseLan()
    }

    private fun performRouteRollback(outcome: RouteSwitchConfirmation.Outcome.RollBack) {
        val pending = outcome.pending
        engine?.cancelPageStateRestore()
        // The snapshot survives the failed target and is restored on the original page instead.
        expectedOrigin = pending.fromOrigin
        initialUrlValue = pending.fromUrl
        currentPageUrl = pending.fromUrl
        lastTimedBootStage = null
        landingPage = null
        failureDocumentKind = SessionErrorKind.OFFLINE
        cancelStartupRetry()
        reconnectingPage = true
        beginLoading(SessionPagePolicy.isWorkspaceHome(pending.fromUrl, pending.fromOrigin), restartExperience = false)
        GeckoRuntimeHolder.trackOriginCookies(pending.fromOrigin)
        LaunchTiming.mark("route_switch_rollback")
        engine?.goBack()
    }

    private fun verifyAndSwitchToOrigin(target: String) {
        val normalized = HostUrlPolicy.normalizeHostOrigin(target) ?: return
        if (normalized == activeOrigin) return
        val previous = activeOrigin
        val canonical = hostOrigin.ifEmpty { expectedOrigin }
        val record = store.findByOriginOrRoute(canonical) ?: return
        if (!record.allows(normalized)) return
        scheduleRouteCheck(30_000L)
        val epoch = ++networkSwitchEpoch
        fun current() = networkSwitchEpoch == epoch
        sessionScope.launch {
            val probeOk = LanFastProbe.probe(normalized, 2_000L).matches(record.fingerprintFor(normalized))
            if (!current()) return@launch
            val auth = if (probeOk) connection.authorize(normalized) else RouteAccess.AuthCheckResult.TRANSIENT_ERROR
            mainHandler.post {
                if (isDestroyed || isFinishing || !current() || hostOrigin != canonical || activeOrigin != previous) return@post
                when (auth) {
                    RouteAccess.AuthCheckResult.AUTHORIZED -> switchAuthorizedRoute(normalized, userInitiated = true) {
                        current() && activeOrigin == previous
                    }
                    RouteAccess.AuthCheckResult.UNAUTHORIZED,
                    RouteAccess.AuthCheckResult.REVOKED,
                    -> {
                        LaunchTiming.mark("alternate_entry_unauthorized")
                        val message = if (chineseLocale()) "公网入口缺少有效授权，请在设备列表重新配对。" else
                            "Public entry lacks authorization. Re-pair from Devices."
                        Toast.makeText(this@SessionWebViewActivity, message, Toast.LENGTH_SHORT).show()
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

    internal fun onTransportLost() {
        if (engine?.transport?.lost == true) scheduleRouteCheck(0L)
    }

    private fun moveLiveEntry(
        target: String, current: () -> Boolean, record: HostRecord, commitMode: (() -> Unit)? = null,
    ): Boolean {
        val browser = engine ?: return false
        val fingerprint = browser.transport.fingerprint ?: return false
        val computer = record.computerFingerprint ?: record.fingerprint.takeUnless { record.kind == HostRecord.KIND_SERVICE }
            ?: return false
        if (fingerprint != computer) {
            LaunchTiming.mark("alternate_entry_unauthorized")
            return true
        }
        browser.moveEntry(target, ConnectionPolicy.isLanOrigin(record, target), current = {
            current() && !store.isRevoked(expectedOrigin) && connection.stillPaired(record, target, commitMode != null)
        }) { moved ->
            if (moved) {
                ++networkSwitchEpoch
                commitMode?.invoke()
                directLatencyMs = null
                directReady = false
                if (commitMode == null) browser.notifyStateChanged()
                followNotificationRoute()
                LaunchTiming.mark("transport_switched")
                scheduleRouteCheck(30_000L)
            } else if (current() && canCompareRoutes()) {
                if (commitMode != null) Toast.makeText(this, R.string.connection_unchanged, Toast.LENGTH_LONG).show()
                scheduleRouteCheck(ConnectionPolicy.FAILOVER_PROBE_MS)
            }
        }
        return true
    }

    private fun switchAuthorizedRoute(
        target: String,
        userInitiated: Boolean = false,
        optimization: Boolean = false,
        current: () -> Boolean,
    ) {
        if (!page.loaded) {
            executeVerifiedRouteSwitch(target, null)
            return
        }
        val record = store.findByOrigin(hostOrigin) ?: return
        if (!optimization && moveLiveEntry(target, current, record)) return
        engine?.inspectPageState(1_500L) { snapshot ->
            if (isFinishing || isDestroyed || !current()) return@inspectPageState
            if (optimization) {
                if (snapshot == null || snapshot.uploading) return@inspectPageState
                if (moveLiveEntry(target, current, record)) return@inspectPageState
                if (snapshot.draftText.isNotEmpty() || keyboardVisible()) return@inspectPageState
            }
            val evaluation = RouteSwitchPolicy.evaluate(snapshot)
            LaunchTiming.mark("route_switch_eval", mapOf("lossless" to evaluation.canAutoSwitch))
            if (userInitiated || evaluation.canAutoSwitch) {
                executeVerifiedRouteSwitch(target, snapshot)
            }
        }
    }

    private fun executeVerifiedRouteSwitch(targetOrigin: String, snapshot: PageStateSnapshot?) {
        val normalized = HostUrlPolicy.normalizeHostOrigin(targetOrigin) ?: return
        cancelWorkspaceResume()
        ++networkSwitchEpoch
        val previousOrigin = expectedOrigin
        val previousUrl = currentPageUrl ?: initialUrlValue ?: "$previousOrigin/"
        val targetUrl = RouteSwitchPolicy.targetUrl(normalized, snapshot?.path)
        val restore = snapshot?.takeIf {
            it.draftText.isNotEmpty() || !it.sessionId.isNullOrBlank() || (!it.atBottom && it.scrollTop > 0)
        }
        if (restore != null) {
            store.findByOrigin(hostOrigin)?.let { checkpoint.save(it, normalized, restore, transferring = true) }
            // The switch stays unconfirmed until the target workspace reports a successful restore.
            routeConfirmation.begin(
                RouteSwitchConfirmation.Pending(
                    id = nextRestoreId(),
                    fromOrigin = previousOrigin,
                    fromUrl = previousUrl,
                    toOrigin = normalized,
                    snapshot = restore,
                ),
            )
        } else {
            routeConfirmation.reset()
        }
        lastTimedBootStage = null
        reconnectingPage = true
        beginLoading(true, restartExperience = false)
        expectedOrigin = normalized
        initialUrlValue = targetUrl
        currentPageUrl = targetUrl
        GeckoRuntimeHolder.trackOriginCookies(normalized)
        LaunchTiming.mark("route_switched")
        engine?.loadUrl(targetUrl)
    }

    private fun followNotificationRoute() {
        val prefs = NotificationPrefs(applicationContext)
        if (!prefs.getEnabled()) return
        val previous = prefs.getHostOrigin() ?: return
        if (activeOrigin == previous) return
        val record = store.findByOrigin(hostOrigin) ?: return
        if (store.findByOriginOrRoute(previous)?.id != record.id || !record.allows(activeOrigin)) return
        if (prefs.setTarget(activeOrigin, record.name) && NotificationMonitorService.hasNotificationPermission(this)) {
            NotificationMonitorService.start(this)
        }
    }

    /** Called by the native bridge on the main thread after its origin check. */
    internal fun getBackgroundNotifyStateJson(): String {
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

    /** The bridge replies with the current state. A permission result sends a later update. */
    internal fun setBackgroundNotifyEnabled(enabled: Boolean): Boolean {
        val prefs = NotificationPrefs(applicationContext)
        if (!enabled) {
            pendingBackgroundNotifyEnable = false
            pendingTargetOrigin = null
            pendingTargetName = null
            NotificationMonitorService.stop(this)
            return true
        }
        val origin = HostUrlPolicy.normalizeHostOrigin(activeOrigin) ?: return false
        val name = store.findByOriginOrRoute(origin)?.name?.trim()?.takeIf { it.isNotEmpty() }
            ?: Uri.parse(origin).host
            ?: origin
        if (!prefs.setTarget(origin, name)) return false
        val runtimePermissionNeeded = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        if (!runtimePermissionNeeded) {
            prefs.setEnabled(true)
            if (!NotificationMonitorService.hasNotificationPermission(this) || !NotificationMonitorService.start(this)) {
                prefs.setEnabled(false)
                return false
            }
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
        val activeRoutes = activeRecord?.effectiveRoutes?.map { it.origin }?.toSet().orEmpty()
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
                    returnToHostList()
                }
                return
            }
            NewIntentDecision.RECREATE -> {
                cancelWorkspaceResume()
                setIntent(intent)
                parseLaunchIntent(intent)
                if (deletedNotificationLaunch) {
                    returnToHostList()
                    return
                }
                recreate()
            }
        }
    }

    private fun retryTransientStartup(): Boolean {
        if (startupRetry == StartupRetry.PENDING) return true
        if (startupRetry != StartupRetry.AVAILABLE || loading?.home != true || bootState != null || pageError != null ||
            isFinishing || isDestroyed || intent.hasExtra(EXTRA_PAIRING_URL)
        ) return false
        startupRetry = StartupRetry.PENDING
        mainHandler.postDelayed(retryStartup, 500L)
        return true
    }

    private fun cancelStartupRetry() {
        if (startupRetry == StartupRetry.PENDING) startupRetry = StartupRetry.USED
        mainHandler.removeCallbacks(retryStartup)
    }

    private fun failPage(failure: SessionFailure) {
        pendingLaunchTransport = null
        snapshots.clearAll()
        cancelWorkspaceResume()
        cancelStartupRetry()
        hideLoadingImmediately()
        page = SessionPageState.Failed(failure)
    }

    internal fun onPageError(message: String) {
        if (pageError?.kind == SessionErrorKind.SSL) return
        if (cachedShellOrigin != null && bootState == null && expectedOrigin == cachedShellOrigin) {
            AppCacheState.clearShellCachedOrigin(applicationContext, expectedOrigin)
            cachedShellOrigin = null
        }
        // A failed target must not surface as a plain offline error: recover the original page instead.
        if (handleRouteSwitchInterrupted()) return
        if (retryTransientStartup()) return
        failPage(SessionFailure(SessionErrorKind.OFFLINE, message))
    }

    internal fun onEngineStopped() {
        if (isFinishing || isDestroyed) return
        failPage(SessionFailure(SessionErrorKind.ENGINE))
    }

    internal fun onSslError() {
        cancelStartupRetry()
        if (handleRouteSwitchInterrupted()) return
        failPage(SessionFailure(SessionErrorKind.SSL))
    }

    internal fun onPageStarted(url: String) {
        resetBackSequence()
        if (pageError?.kind == SessionErrorKind.ENGINE) return
        cancelStartupRetry()
        val continuingLaunch = loading?.home == true && bootState == null
        currentPageUrl = url
        cancelRouteCheck()
        directLatencyMs = null
        directReady = false
        dismissRoutes()
        landingPage = null
        failureDocumentKind = SessionErrorKind.OFFLINE
        val home = SessionPagePolicy.isWorkspaceHome(url, expectedOrigin)
        if (!home || !HostUrlPolicy.sameOrigin(url, expectedOrigin)) {
            pendingLaunchTransport = null
        }
        if (!home || !continuingLaunch) cancelWorkspaceResume()
        beginLoading(home, restartExperience = !(continuingLaunch && home))
    }

    internal fun onPageFinished(success: Boolean) {
        if (success) {
            cancelStartupRetry()
            page = page.documentLoaded()
            val home = loading?.home == true && !nonWorkspaceDocument &&
                SessionPagePolicy.isWorkspaceHome(currentPageUrl ?: initialUrlValue, expectedOrigin)
            // Pairing, host list, 403 and every other non-workspace page reveal immediately.
            if (!home) hideLoadingImmediately()
        } else {
            if (handleRouteSwitchInterrupted()) return
            if (retryTransientStartup()) return
            if (pageError == null) failPage(SessionFailure(SessionErrorKind.OFFLINE))
        }
    }

    internal fun onLanding(url: String) {
        if (HostUrlPolicy.isHttpUrl(url)) {
            if (url != currentPageUrl) resetBackSequence()
            currentPageUrl = url
        }
        handleLanding(url)
    }

    internal fun onPageTitle(title: String?) {
        val hint = SessionPagePolicy.landingTitle(title) ?: return
        if (bootState != null || routeConfirmation.armed || checkpoint.pending) return
        if (nonWorkspaceDocument) {
            if (failureDocument && hint == SessionPagePolicy.Landing.FAILURE && SessionPagePolicy.isAuthFailureTitle(title)) {
                failureDocumentKind = SessionErrorKind.PAIRING
            }
            return
        }
        if (hint == SessionPagePolicy.Landing.FAILURE && SessionPagePolicy.isAuthFailureTitle(title)) {
            failureDocumentKind = SessionErrorKind.PAIRING
        }
        landingPage = hint
        if (page.loaded) hideLoadingImmediately()
    }

    internal fun onEntryError(revoked: Boolean) {
        if (revoked) onAccessRevoked()
        if (bootState != null || handleRouteSwitchInterrupted()) return
        if (revoked) failureDocumentKind = SessionErrorKind.PAIRING
        landingPage = SessionPagePolicy.Landing.FAILURE
        cancelWorkspaceResume()
        if (page.loaded) hideLoadingImmediately()
    }

    internal fun onAccessRevoked() {
        pairingCheck?.cancel()
        pendingLaunchTransport = null
        cachedShellOrigin = null
        snapshots.clearAll()
        routeConfirmation.reset()
        cancelWorkspaceResume()
        engine?.cancelPageStateRestore()
        cancelRouteCheck()
        if (activeOrigin.isNotEmpty()) store.setRevoked(activeOrigin, true)
        store.findByOrigin(hostOrigin)?.let { SessionSnapshot.delete(applicationContext, it.id) }
        engine?.transport?.clear()
    }

    internal fun onBootState(state: SessionBootState) {
        val current = loading ?: return
        val next = current.progress(state)
        if (next === current) return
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
        page = next
        if (state.stage == BootStage.READY || state.stage == BootStage.FAILED) {
            if (state.stage == BootStage.READY) {
                workspaceOpened()
                followNotificationRoute()
                if (!isNewHostLaunch || reconnectingPage || checkpoint.preview != null ||
                    snapshots.hasActiveCover
                ) {
                    hideLoadingImmediately()
                }
                restoreWorkspace()
            }
            cancelLoadingTimers()
        } else {
            scheduleLoadingTimers(SessionLoadingPolicy.ACTIVE_BOOT_TIMEOUT_MS)
        }
    }

    internal fun onLaunchTiming(json: String) {
        val payload = runCatching { JSONObject(json) }.getOrNull() ?: return
        val event = payload.optString("event")
        if (!event.matches(Regex("[a-z0-9_]{1,40}"))) return
        if (event == "route_degraded" && routeCheck?.isActive != true) scheduleRouteCheck(100L)
        if (event == "direct_state") {
            // An older bridge may report an active direct channel without a sample.
            directReady = payload.optBoolean("ready")
            directLatencyMs = if (directReady && payload.optString("line") == "direct") {
                payload.optLong("directLatencyMs", 0L)
            } else null
        }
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

    internal fun openExternalUrl(uri: Uri) {
        openInBrowser(uri)
    }

    internal fun openExternalScheme(uri: Uri) {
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

    internal fun launchFileChooser(intent: Intent): Boolean = filePicker.launch(intent)

    internal fun handleDownload(url: String, userAgent: String?, contentDisposition: String?, mimetype: String?) =
        downloadAttachment(url, userAgent, contentDisposition, mimetype, ::openInBrowser)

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

    internal fun openPreview(url: String): Boolean = startPreview(url, expectedOrigin)

    /** Called by the bridge on the main thread after origin/path validation, or by popup routing. */
    fun startPreview(url: String, origin: String): Boolean {
        if (origin != expectedOrigin) return false
        if (!HostUrlPolicy.isWorkspacePreviewUrl(url, expectedOrigin)) return false
        val entry = Uri.parse(activeOrigin)
        val preview = Uri.parse(url).buildUpon().scheme(entry.scheme).encodedAuthority(entry.encodedAuthority).build()
        return try {
            startActivity(
                Intent(this, PreviewActivity::class.java)
                    .putExtra(PreviewActivity.EXTRA_PREVIEW_URL, preview.toString())
                    .putExtra(PreviewActivity.EXTRA_EXPECTED_ORIGIN, activeOrigin),
            )
            true
        } catch (_: Exception) {
            false
        }
    }

    internal val routePreference: String
        get() = store.findByOrigin(hostOrigin)?.mode?.wire ?: ConnectionMode.AUTO.wire

    internal fun openRoutes() {
        val record = store.findByOrigin(hostOrigin)
        if (record == null) {
            Toast.makeText(this, R.string.connection_unavailable, Toast.LENGTH_SHORT).show()
            return
        }
        routePicker = record
        checkRoutes(record)
    }

    private fun checkRoutes(record: HostRecord) {
        val direct = engine?.takeIf { directReady && record.mode == ConnectionMode.AUTO }
        routeProbes.start(listOf(record), direct?.let { it::probeDirect })
    }

    internal fun onDirectSample(id: Long, ms: Long?) = routeProbes.completeDirect(id, ms)

    private fun dismissRoutes() {
        routePicker = null
        routeProbes.cancel()
    }

    internal fun openSettings() {
        if (isFinishing || isDestroyed) return
        try {
            panelLauncher.launch(
                Intent(this, SettingsActivity::class.java)
                    .putExtra(SettingsActivity.EXTRA_HOST_ORIGIN, hostOrigin.ifEmpty { expectedOrigin })
                    .putExtra(SettingsActivity.EXTRA_ACTIVE_ORIGIN, activeOrigin.ifEmpty { hostOrigin }),
            )
        } catch (_: Exception) {
            Toast.makeText(this, R.string.settings_open_failed, Toast.LENGTH_SHORT).show()
        }
    }

    internal fun openInAppUpdate() {
        if (isFinishing || isDestroyed) return
        if (BuildConfig.DEBUG) {
            Toast.makeText(this, getString(R.string.update_debug_build_unavailable), Toast.LENGTH_LONG).show()
            return
        }
        if (updateSnapshot.phase !is AppUpdatePhase.Idle) {
            showUpdateSheet = true
            return
        }
        if (updateSnapshot.checking) return
        AppUpdateManager.checkForUpdates(this, activeOrigin.ifEmpty { hostOrigin }, force = true) { outcome ->
            if (isDestroyed || isFinishing) return@checkForUpdates
            when (outcome) {
                is ManualCheckOutcome.UpdateAvailable -> showUpdateSheet = true
                ManualCheckOutcome.UpToDate -> Toast.makeText(this, R.string.update_dialog_up_to_date_title, Toast.LENGTH_SHORT).show()
                ManualCheckOutcome.NoRelease -> Toast.makeText(this, R.string.update_dialog_no_release_title, Toast.LENGTH_SHORT).show()
                is ManualCheckOutcome.Failed -> {
                    Toast.makeText(this, AppUpdateHelper.updateCheckErrorMessage(this, outcome.error), Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    private fun maybeAutoPresentRecommendedUpdate(snapshot: AppUpdateSnapshot) {
        if (!recommendedUpdateHost || showUpdateSheet || BuildConfig.DEBUG) return
        val manifest = when (val phase = snapshot.phase) {
            is AppUpdatePhase.Available -> phase.manifest
            is AppUpdatePhase.ReadyToInstall -> phase.manifest
            else -> null
        } ?: return
        if (!AppUpdateStore(applicationContext).isSkippedForAutoCheck(manifest.versionCode)) {
            showUpdateSheet = true
        }
    }

    private fun dismissUpdateSheet() {
        if (requiredUpdateVersion != null) return
        val versionCode = when (val phase = updateSnapshot.phase) {
            is AppUpdatePhase.Available -> phase.manifest.versionCode
            is AppUpdatePhase.ReadyToInstall -> phase.manifest.versionCode
            else -> null
        }
        if (versionCode != null && recommendedUpdateHost) {
            AppUpdateManager.skipVersion(applicationContext, versionCode)
        }
        showUpdateSheet = false
    }

    private fun changeConnectionMode(mode: ConnectionMode) {
        val record = store.findByOrigin(hostOrigin)?.copy(mode = mode) ?: return
        val epoch = ++networkSwitchEpoch
        pendingLaunchTransport = null
        val active = activeOrigin
        val stay = record.allows(active)
        val leavingDirect = mode == ConnectionMode.PUBLIC_ONLY && directLatencyMs != null
        fun current() = !isFinishing && !isDestroyed && epoch == networkSwitchEpoch && active == activeOrigin
        fun unchanged() {
            Toast.makeText(this, R.string.connection_unchanged, Toast.LENGTH_LONG).show()
        }
        fun commit() {
            if (!store.setConnectionMode(record.id, mode)) return unchanged()
            engine?.notifyStateChanged()
        }
        if (stay && mode == ConnectionMode.AUTO) {
            commit()
            sessionScope.launch(Dispatchers.Main.immediate) {
                ConnectionPolicy.resumeAutomatic(record, active,
                    refresh = { withContext(Dispatchers.IO) { connection.refresh(active, true) } },
                    schedule = { if (current()) scheduleRouteCheck(it) },
                )
            }
            return
        }
        // A declined mode change leaves the previous mode running on the same page.
        scheduleRouteCheck(30_000L)
        if (stay) {
            if (leavingDirect) {
                engine?.inspectPageState(1_500L) { state ->
                    if (!current()) return@inspectPageState
                    if (state == null || state.uploading) unchanged() else commit()
                }
                return
            }
            commit()
            return
        }
        val network = LaunchTiming.detectNetworkState(applicationContext)
        sessionScope.launch {
            val winner = connection.selectForMode(record, active, network)
            mainHandler.post {
                if (!current()) return@post
                if (winner == null) return@post unchanged()
                engine?.inspectPageState(1_500L) { snapshot ->
                    if (!current()) return@inspectPageState
                    if (snapshot == null || snapshot.uploading) return@inspectPageState unchanged()
                    if (moveLiveEntry(winner, ::current, record, ::commit)) return@inspectPageState
                    val evaluation = RouteSwitchPolicy.evaluate(snapshot)
                    if (!evaluation.canAutoSwitch) {
                        Toast.makeText(this@SessionWebViewActivity,
                            RouteSwitchPolicy.riskSummary(evaluation.risks, chineseLocale()), Toast.LENGTH_LONG).show()
                        return@inspectPageState
                    }
                    commit()
                    executeVerifiedRouteSwitch(winner, snapshot)
                }
            }
        }
    }

    internal fun pickHost() {
        val host = store.findByOrigin(hostOrigin) ?: return returnToHostList()
        panelLauncher.launch(HostPickerActivity.intent(this, host.id))
    }

    internal fun returnToHostList() {
        resetBackSequence()
        // Persist that the user exited to the host list so killing and relaunching the app stays here.
        if (::store.isInitialized) store.setStayOnHostList(true)
        // Router-launched sessions have no HostListActivity below them; CLEAR_TOP then starts a fresh
        // list in this task, while sessions opened from the list return to the existing instance.
        LaunchTiming.mark("return_to_hosts", mapOf("hostListBelow" to !isTaskRoot))
        val intent = Intent(this, HostListActivity::class.java)
            .putExtra(HostListActivity.EXTRA_SKIP_AUTO_CONNECT, true)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        try {
            startActivity(intent)
        } catch (_: Exception) {
            // Still finish so the user is never trapped on the error overlay.
        }
        finish()
    }

    /** Called by the bridge on the main thread only. */
    internal fun applyKeepScreenOn(enabled: Boolean): Boolean {
        if (enabled) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
        return true
    }

    private fun retryLoad() {
        cancelStartupRetry()
        snapshots.clearAll()
        if (pageError?.kind == SessionErrorKind.ENGINE) {
            recreate()
            return
        }
        if (coldEnginePending) attachColdEngineIfNeeded(startInitialLoad = false)
        lastTimedBootStage = null
        landingPage = null
        failureDocumentKind = SessionErrorKind.OFFLINE
        cachedShellOrigin = null
        pendingLaunchTransport = null
        LaunchTiming.mark("launch_retry")
        // A manual retry abandons the unconfirmed switch but keeps its snapshot armed for the next page.
        routeConfirmation.abandonForRetry(::nextRestoreId)
        val pairingLaunch = intent?.getStringExtra(EXTRA_PAIRING_URL)?.isNotBlank() == true
        if (pairingLaunch) {
            val target = currentPageUrl ?: initialUrlValue
            beginLoading(SessionPagePolicy.isWorkspaceHome(target, expectedOrigin))
            engine?.reloadOrLoadInitial()
            return
        }
        beginLoading(true)
        RouteReachabilityCache.shared.invalidateHost(hostOrigin)
        requestedEntryOrigin = null
        startEntryProbe(store.findByOrigin(hostOrigin))
        engine?.loadInitial(retry = true)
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
        // A delayed authorization or session list must not navigate away from a new interaction.
        if (event.actionMasked == MotionEvent.ACTION_DOWN && page is SessionPageState.Visible && checkpoint.pending) {
            cancelWorkspaceResume()
            scheduleRouteCheck(2_000L)
        }
        // A tap between Back presses starts a new interaction, even if the user
        // has already closed the resulting panel using its own controls.
        if (event.actionMasked == MotionEvent.ACTION_UP) {
            resetBackSequence()
            if (canCaptureSnapshot()) {
                snapshots.scheduleIdleCapture(SessionSnapshotController.IDLE_TOUCH_MS) { captureSnapshot(immediate = false) }
            }
        }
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
        if (requiredUpdateVersion != null && pageError == null) {
            returnToHostList()
            return
        }
        val epoch = backEpoch
        val hasError = pageError != null || bootState?.stage == BootStage.FAILED
        val invalidLaunch = expectedOrigin.isEmpty() || initialUrlValue == null
        val pairingPage = SessionPagePolicy.isPairingPage(currentPageUrl ?: initialUrlValue, expectedOrigin)
        if (SessionBackPolicy.returnFromFailure(active?.hasPopup() == true, failureDocument, loading?.home == true)) {
            returnToHostList()
            return
        }
        if (active != null && !active.hasPopup() && !hasError && !invalidLaunch && !pairingPage) {
            if (loadingShown || nonWorkspaceDocument) {
                if (active.canGoBack()) active.goBack() else returnToHostList()
                return
            }
            active.dispatchBackToWeb { result ->
                if (isDestroyed || isFinishing || epoch != backEpoch || engine !== active) return@dispatchBackToWeb
                if (loadingShown || pageError != null || requiredUpdateVersion != null || bootState?.stage == BootStage.FAILED ||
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
            SessionBackAction.RETURN_TO_HOSTS -> returnToHostList()
            SessionBackAction.SHOW_EXIT_HINT -> {
                exitHint = ExitHint(home ?: return, pressedAt)
                exitLabel.showHint(SessionLoadingCopy.returnToHostsHint(chineseLocale()), pressedAt)
            }
        }
    }

    private fun beginLoading(homeTarget: Boolean, restartExperience: Boolean = true) {
        page = SessionPageState.Loading(homeTarget)
        if (restartExperience) {
            launchAttempt += 1
            if (homeTarget) resolveLaunchMode()
        }
        if (homeTarget) scheduleLoadingTimers(SessionLoadingPolicy.TIMEOUT_MS) else cancelLoadingTimers()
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

    private fun cancelLoadingTimers() {
        mainHandler.removeCallbacks(loadingTimeoutRunnable)
        mainHandler.removeCallbacks(stallTimeoutRunnable)
        mainHandler.removeCallbacks(slowHintRunnable)
    }

    private fun scheduleLoadingTimers(timeoutMs: Long) {
        cancelLoadingTimers()
        mainHandler.postDelayed(loadingTimeoutRunnable, timeoutMs)
        mainHandler.postDelayed(stallTimeoutRunnable, SessionLaunchPolicy.stallTimeoutMs(bootState?.stage))
        mainHandler.postDelayed(slowHintRunnable, SessionLaunchPolicy.SLOW_HINT_MS)
    }

    private fun hideLoadingImmediately() {
        reconnectingPage = false
        snapshots.finishReveal(allowFade = pageError == null)
        val wasHomeOverlay = loading?.home == true
        cancelLoadingTimers()
        page = page.reveal()
        if (wasHomeOverlay) LaunchTiming.mark("launch_overlay_hidden")
        scheduleRouteCheck(5_000L)
        if (page.loaded && bootState?.stage == BootStage.READY) {
            snapshots.scheduleIdleCapture(SessionSnapshotController.IDLE_INITIAL_MS) { captureSnapshot(immediate = false) }
        }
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
        val dark = AppThemePolicy.resolveDarkTheme(AppThemeState.mode, systemDark)
        val portrait = newConfig.orientation != Configuration.ORIENTATION_LANDSCAPE
        snapshots.invalidateIfMismatched(dark, portrait)
        syncSystemBarAppearance(dark)
    }

    internal val pairingBootstrapKey: String?
        get() = intent?.getStringExtra(EXTRA_BOOTSTRAP_KEY)

    private fun workspaceOpened() {
        if (isFinishing || isDestroyed || intent.hasExtra(EXTRA_PAIRING_URL) || store.isRevoked(activeOrigin)) return
        store.setStayOnHostList(false)
        if (!visitPending) return
        visitPending = false
        store.recordVisit(hostOrigin, create = isNewHostLaunch) ?: return
        if (isNewHostLaunch) refreshLanding("/")
    }

    private fun handleLanding(url: String?) {
        if (url == null || !HostUrlPolicy.sameOrigin(url, expectedOrigin)) return
        val path = Uri.parse(url).path ?: return
        if (path != "/" && path != "/hosts") return
        val pairing = intent.getStringExtra(EXTRA_PAIRING_URL)
        if (pairing.isNullOrBlank()) {
            if (!tryingNewAddress) refreshLanding(path)
            return
        }
        if (pairingCheck?.isActive == true) return
        val active = expectedOrigin
        val link = HostUrlPolicy.parsePairingUrl(pairing)?.takeIf { it.origin == active } ?: return
        pairingCheck = sessionScope.launch(Dispatchers.Main.immediate) {
            val authorized = withContext(Dispatchers.IO) {
                RouteAccess.pairedEntry(link, GeckoRuntimeHolder.getCookieHeader(active, fresh = true))
            }
            if (!authorized || isFinishing || isDestroyed || expectedOrigin != active ||
                intent.getStringExtra(EXTRA_PAIRING_URL) != pairing) return@launch
            val saved = store.recordVisit(hostOrigin.ifEmpty { active }, create = true)
            if (saved == null) {
                Toast.makeText(this@SessionWebViewActivity, R.string.hostlist_error_read_failed, Toast.LENGTH_LONG).show()
                return@launch
            }
            finishPairing(saved)
            refreshLanding(path, allowFingerprintChange = true)
        }
    }

    private fun finishPairing(saved: HostRecord) {
        store.setStayOnHostList(false)
        val origin = saved.origin
        store.clearPrivateData(saved.id)
        if (pairingBootstrapKey != null && expectedOrigin != origin) {
            store.applyDiscovery(origin, null, HostRecord.KIND_GATEWAY,
                intent.getStringExtra(EXTRA_PAIRING_FINGERPRINT),
                listOf(HostRoute(HostRouteType.PUBLIC, origin), HostRoute(HostRouteType.LAN, expectedOrigin)),
                allowFingerprintChange = true)
        }
        intent.removeExtra(EXTRA_PAIRING_URL)
        intent.removeExtra(EXTRA_BOOTSTRAP_KEY)
        intent.removeExtra(EXTRA_PAIRING_FINGERPRINT)
        intent.putExtra(EXTRA_ORIGIN, origin)
        store.clearRevokedForHost(origin)
    }

    private fun refreshLanding(path: String, allowFingerprintChange: Boolean = false) {
        val origin = hostOrigin.ifEmpty { expectedOrigin }
        val now = SystemClock.elapsedRealtime()
        synchronized(landingLock) {
            if (!allowFingerprintChange && lastDiscoveryAt != 0L && now - lastDiscoveryAt < DISCOVERY_THROTTLE_MS) return
            lastDiscoveryAt = now
        }
        sessionScope.launch { connection.redeemPending() }
        val active = expectedOrigin
        sessionScope.launch {
            val updated = connection.refresh(active, path == "/", allowFingerprintChange) ?: return@launch
            mainHandler.post {
                if (!isDestroyed && !isFinishing && origin == hostOrigin) {
                    evaluateHostCompatibility(updated)
                    engine?.notifyStateChanged()
                    scheduleRouteCheck(2_000L)
                }
            }
        }
    }

    private fun restoreWorkspace() {
        if (isFinishing || isDestroyed || nonWorkspaceDocument || bootState?.stage != BootStage.READY ||
            store.isRevoked(expectedOrigin)) return
        // Start the restore budget only once DSH has mounted this workspace.
        val transfer = routeConfirmation.restoreFor(expectedOrigin)
        if (transfer != null) {
            if (engine?.restorePageState(transfer) != true) {
                onPageStateRestoreResult(PageStateRestoreResult(id = transfer.id))
            }
            return
        }
        checkpoint.applyTo(expectedOrigin) { engine?.restorePageState(PendingPageStateRestore("checkpoint", it)) == true }
        scheduleRouteCheck(2_000L)
    }

    private fun cancelWorkspaceResume() {
        checkpoint.cancel { engine?.cancelPageStateRestore() }
    }

    private fun saveWorkspace() {
        if (!page.loaded || bootState?.stage != BootStage.READY || nonWorkspaceDocument ||
            routeConfirmation.armed || checkpoint.pending || store.isRevoked(activeOrigin)) return
        val record = store.findByOrigin(hostOrigin) ?: return
        val active = activeOrigin
        val generation = ++pauseGeneration
        engine?.inspectPageState(500L) { snapshot ->
            if (generation == pauseGeneration && snapshot != null && active == activeOrigin) checkpoint.save(record, active, snapshot)
        }
    }

    private fun canCaptureSnapshot(): Boolean {
        if (isDestroyed || isFinishing || engine == null || engine?.hasPopup() == true) return false
        if (!page.loaded || bootState?.stage != BootStage.READY || loadingShown) return false
        if (pageError != null || requiredUpdateVersion != null || nonWorkspaceDocument) return false
        if (routeConfirmation.armed || checkpoint.pending || routePicker != null || actionMode != null) return false
        if (intent.hasExtra(EXTRA_PAIRING_URL) || keyboardVisible()) return false
        if (!SessionPagePolicy.isWorkspaceHome(currentPageUrl ?: initialUrlValue, expectedOrigin)) return false
        return !store.isRevoked(activeOrigin) && !store.isRevoked(expectedOrigin)
    }

    private fun captureSnapshot(immediate: Boolean) {
        val record = store.findByOrigin(hostOrigin) ?: return
        val browser = engine ?: return
        snapshots.capture(
            immediate = immediate,
            hostId = record.id,
            browser = browser,
            busy = routeCheck?.isActive == true,
            canCapture = ::canCaptureSnapshot,
        )
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        captureSnapshot(immediate = true)
    }

    override fun onPause() {
        snapshots.cancelIdleCapture()
        captureSnapshot(immediate = true)
        saveWorkspace()
        foreground = false
        cancelRouteCheck()
        resetBackSequence()
        AppUpdateManager.detachForegroundUi(this)
        AppUpdateManager.removeListener(sessionUpdateListener)
        NotificationMonitorService.setAppVisible(false)
        super.onPause()
        engine?.onPause()
    }

    override fun onResume() {
        super.onResume()
        syncSystemBarAppearance()
        ++pauseGeneration
        if (page.loaded && !checkpoint.pending && !routeConfirmation.armed && !intent.hasExtra(EXTRA_PAIRING_URL)) {
            store.findByOrigin(hostOrigin)?.let { checkpoint.resumed(it.id) }
        }
        foreground = true
        if (coldEnginePending && !snapshots.isLoadingCover) {
            scheduleColdEngineAfterNextFrame()
        }
        if (intent.hasExtra(EXTRA_PAIRING_URL)) handleLanding(currentPageUrl)
        val immediateFailover = engine?.transport?.lost == true ||
            (isLanEntry && LaunchTiming.detectNetworkState(applicationContext).shouldPauseLan())
        scheduleRouteCheck(if (immediateFailover) 0L else 500L)
        engine?.onResume()
        if (canCaptureSnapshot()) {
            snapshots.scheduleIdleCapture(SessionSnapshotController.IDLE_INITIAL_MS) { captureSnapshot(immediate = false) }
        }
        AppUpdateManager.addListener(sessionUpdateListener)
        NotificationMonitorService.setAppVisible(true)
        if (::store.isInitialized) {
            val prefs = NotificationPrefs(applicationContext)
            if (prefs.getEnabled() && NotificationMonitorService.hasNotificationPermission(this)) {
                NotificationMonitorService.start(this)
            }
        }
        refreshBackgroundNotifyUi()
        if (::store.isInitialized) {
            val activeRecord = store.findByOrigin(activeOrigin.ifEmpty { hostOrigin })
                ?: hostOrigin.takeIf { it.isNotEmpty() }?.let { store.findByOrigin(it) }
            evaluateHostCompatibility(activeRecord)
        }
        if (::store.isInitialized && page.loaded) sessionScope.launch { connection.redeemPending() }
        checkForUpdatesSilently(force = false)
    }

    private fun evaluateHostCompatibility(record: HostRecord?) {
        val eval = AppCompatibilityPolicy.evaluate(
            installedVersion = BuildConfig.VERSION_NAME,
            minAppVersion = record?.minAppVersion,
            recommendedAppVersion = record?.recommendedAppVersion,
        )
        requiredUpdateVersion = eval.minAppVersion.takeIf { eval.level == AppCompatibilityPolicy.CompatibilityLevel.UPDATE_REQUIRED }
        recommendedUpdateHost = eval.level == AppCompatibilityPolicy.CompatibilityLevel.UPDATE_RECOMMENDED
        maybeAutoPresentRecommendedUpdate(updateSnapshot)
        if (eval.level != AppCompatibilityPolicy.CompatibilityLevel.COMPATIBLE && !hostLinkedUpdateChecked) {
            hostLinkedUpdateChecked = true
            checkForUpdatesSilently(force = true)
        }
    }

    private fun checkForUpdatesSilently(force: Boolean = false) {
        if ((!force && autoUpdateChecked) || BuildConfig.DEBUG) return
        autoUpdateChecked = true
        AppUpdateManager.checkForUpdates(this, activeOrigin.ifEmpty { hostOrigin }, force = force)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        // A relaunch can restore the original singleTop intent. Never persist a pairing URL here.
        val savedHost = hostOrigin.takeIf { it.isNotEmpty() && !intent.hasExtra(EXTRA_PAIRING_URL) }
        savedHost?.let {
            outState.putString(STATE_NEXT_HOST, it)
            outState.putBoolean(STATE_NEW_ADDRESS, tryingNewAddress)
        }
    }

    override fun onDestroy() {
        routeProbes.close()
        mainHandler.removeCallbacksAndMessages(null)
        sessionScope.cancel()
        val keep = if (page.loaded && bootState?.stage == BootStage.READY &&
            !nonWorkspaceDocument && pageError == null && requiredUpdateVersion == null &&
            !routeConfirmation.armed && !intent.hasExtra(EXTRA_PAIRING_URL) &&
            !store.isRevoked(activeOrigin) && !store.isRevoked(expectedOrigin)) {
            store.findByOrigin(hostOrigin)?.takeIf { it.fingerprint != null && it.allows(activeOrigin) }
        } else null
        engine?.destroy(keep)
        engine = null
        rootContainer = null
        super.onDestroy()
    }

    companion object {
        private const val STATE_NEXT_HOST = "next_host"
        private const val STATE_NEW_ADDRESS = "new_address"
        const val EXTRA_BOOTSTRAP_KEY = "pairing_bootstrap_key"
        const val EXTRA_PAIRING_FINGERPRINT = "pairing_fingerprint"
        const val EXTRA_PAIRING_URL = "pairing_url"
        const val EXTRA_ORIGIN = "origin"
        const val EXTRA_HOST_ORIGIN = "host_origin"
        const val EXTRA_ENTRY_ORIGIN = "entry_origin"
        const val EXTRA_FROM_NOTIFICATION = "from_notification"
        private const val DISCOVERY_THROTTLE_MS = 3000L
        private const val LAUNCH_PREFS = "dsh_carry_launch"
        private const val KEY_LAST_SPIN_DAY = "last_spin_day"
        private const val KEY_LAST_SPIN_VERSION = "last_spin_version"
        // Tracks whether this OS process has already opened a session (distinguishes cold launch).
        private var processHadSessionLaunch = false
    }
}
