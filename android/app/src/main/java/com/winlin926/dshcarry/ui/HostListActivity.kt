package com.winlin926.dshcarry.ui

import android.app.Activity
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.content.res.Resources
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.MessageQueue
import android.os.SystemClock
import android.view.MotionEvent
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.winlin926.dshcarry.BuildConfig
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.data.AppThemeState
import com.winlin926.dshcarry.data.HostStore
import com.winlin926.dshcarry.engine.BrowserEngineFactory
import com.winlin926.dshcarry.engine.GeckoRuntimeHolder
import com.winlin926.dshcarry.engine.LaunchTiming
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRouteView
import com.winlin926.dshcarry.model.RouteHealth
import com.winlin926.dshcarry.model.RouteProbe
import com.winlin926.dshcarry.model.effectiveRoutes
import com.winlin926.dshcarry.net.DiscoveryClient
import com.winlin926.dshcarry.net.HostProbeClient
import com.winlin926.dshcarry.net.HostProbeClient.ProbeBatch
import com.winlin926.dshcarry.net.HostUrlPolicy
import com.winlin926.dshcarry.net.ProbeOutcome
import com.winlin926.dshcarry.net.RouteAccess
import com.winlin926.dshcarry.update.ApkInstallPolicy
import com.winlin926.dshcarry.update.AppUpdateManager
import com.winlin926.dshcarry.update.AppUpdatePhase
import com.winlin926.dshcarry.update.AppUpdateSnapshot
import com.winlin926.dshcarry.update.InstallMethod
import com.winlin926.dshcarry.update.ManualCheckOutcome
import com.winlin926.dshcarry.update.UpdateManifest
import java.net.URI
import java.util.Locale

private const val MINUTE_MS = 60_000L
private const val HOUR_MS = 60L * MINUTE_MS
private const val DAY_MS = 24L * HOUR_MS

/** Pure duplicate-launcher policy: a non-root HostList started from the home icon must bow out. */
internal object HostListLaunchPolicy {
    fun shouldFinishDuplicateLauncher(
        isTaskRoot: Boolean,
        action: String?,
        hasLauncherCategory: Boolean,
        skipAutoConnect: Boolean,
    ): Boolean = !isTaskRoot &&
        action == Intent.ACTION_MAIN &&
        hasLauncherCategory &&
        !skipAutoConnect

    /** Prewarm GeckoRuntime while the user scans saved computers, never on an empty list or in background. */
    fun shouldPrewarmEngine(
        hasSavedHosts: Boolean,
        runtimeInitialized: Boolean,
        prewarmAlreadyScheduled: Boolean,
        isFinishingOrDestroyed: Boolean,
    ): Boolean = hasSavedHosts &&
        !runtimeInitialized &&
        !prewarmAlreadyScheduled &&
        !isFinishingOrDestroyed
}

internal object HostListBackPolicy {
    /** Requires a second back press within the exit window before moving the host list to background. */
    fun shouldMoveToBackground(lastHintAtMs: Long?, nowMs: Long): Boolean =
        SessionBackPolicy.isWithinExitWindow(lastHintAtMs, nowMs)
}

class HostListActivity : ComponentActivity() {
    private lateinit var store: HostStore
    private lateinit var probeClient: HostProbeClient
    private val mainHandler = Handler(Looper.getMainLooper())
    private var hosts by mutableStateOf<List<HostRecord>>(emptyList())
    private var probeStates by mutableStateOf<Map<String, RouteProbe>>(emptyMap())
    private var activeBatch: ProbeBatch? = null
    private var probeGeneration = 0L
    private var contentRendered = false
    private var awaitingSessionReturn = false
    private var autoUpdateChecked = false
    private var openUpdateCheckRequested = false
    private var openUpdateSheetRequested = false
    private var installReadyUpdateRequested = false
    private var preferredUpdateHostOrigin: String? = null
    private var lastExitHintAtMs: Long? = null
    private var exitLabel: BackHintView? = null
    private var updateSnapshot by mutableStateOf(AppUpdateManager.currentSnapshot())
    private var showUpdateSheet by mutableStateOf(false)
    private var isRefreshing by mutableStateOf(false)
    private var openManualSignal by mutableStateOf(0)
    private var enginePrewarmScheduled = false
    private var enginePrewarmRunnable: Runnable? = null
    private var enginePrewarmIdleHandler: MessageQueue.IdleHandler? = null

    private val updateListener: (AppUpdateSnapshot) -> Unit = { next ->
        if (!isDestroyed) {
            updateSnapshot = next
            if (next.phase is AppUpdatePhase.Idle) {
                showUpdateSheet = false
            }
        }
    }

    private val qrScanLauncher = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        if (result.resultCode == Activity.RESULT_OK &&
            result.data?.getBooleanExtra(QrScanActivity.EXTRA_OPEN_MANUAL, false) == true
        ) {
            openManualSignal++
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        AppThemeState.init(this)
        LaunchTiming.mark("host_list_create")
        enableEdgeToEdge()
        // Re-tapping the desktop icon while a session is already above us must reveal that task
        // instead of stacking a fresh HostList + SessionWebView pair on top.
        if (HostListLaunchPolicy.shouldFinishDuplicateLauncher(
                isTaskRoot = isTaskRoot,
                action = intent?.action,
                hasLauncherCategory = intent?.hasCategory(Intent.CATEGORY_LAUNCHER) == true,
                skipAutoConnect = intent?.getBooleanExtra(EXTRA_SKIP_AUTO_CONNECT, false) == true,
            )
        ) {
            finish()
            overridePendingTransition(0, 0)
            return
        }
        syncSystemBarIcons()
        store = HostStore(applicationContext)
        probeClient = HostProbeClient()
        hosts = store.getAll()
        consumeUpdateIntentFlags(intent)
        // Fresh launch: open the last host before attaching the list UI; render it only if we stay or return.
        if (savedInstanceState == null && tryAutoConnect()) {
            awaitingSessionReturn = true
            overridePendingTransition(0, 0)
            return
        }
        renderHostListContent()
    }

    private fun consumeUpdateIntentFlags(source: Intent?) {
        if (source == null) return
        if (source.getBooleanExtra(EXTRA_OPEN_UPDATE_CHECK, false)) {
            openUpdateCheckRequested = true
        }
        if (source.getBooleanExtra(EXTRA_OPEN_UPDATE_SHEET, false) || source.action == ACTION_OPEN_UPDATE_SHEET) {
            openUpdateSheetRequested = true
        }
        if (source.getBooleanExtra(EXTRA_INSTALL_READY_UPDATE, false) || source.action == ACTION_INSTALL_READY_UPDATE) {
            installReadyUpdateRequested = true
        }
        source.getStringExtra(EXTRA_UPDATE_HOST_ORIGIN)?.trim()?.takeIf { it.isNotEmpty() }?.let {
            preferredUpdateHostOrigin = it
        }
    }

    private fun renderHostListContent() {
        if (contentRendered) return
        contentRendered = true
        setContent {
            DshCarryTheme {
                HostListRedesigned(
                    hosts = hosts,
                    probeStates = probeStates,
                    updateSnapshot = updateSnapshot,
                    showUpdateSheet = showUpdateSheet,
                    isRefreshing = isRefreshing,
                    openManualSignal = openManualSignal,
                    onRefresh = { refresh(userInitiated = true) },
                    onOpenSettings = {
                        startActivity(Intent(this@HostListActivity, SettingsActivity::class.java))
                    },
                    onScan = { qrScanLauncher.launch(Intent(this@HostListActivity, QrScanActivity::class.java)) },
                    onOpenHost = { host, view -> openHostWithView(host, view) },
                    onRename = { id, name ->
                        val ok = store.rename(id, name)
                        if (ok) refresh()
                        ok
                    },
                    onSelectPreferredRoute = { id, origin ->
                        val ok = store.setPreferredRouteOrigin(id, origin)
                        if (ok) {
                            reloadHosts()
                            val toastText = if (origin == null) {
                                getString(R.string.settings_route_saved_auto)
                            } else {
                                getString(R.string.settings_route_saved_manual)
                            }
                            Toast.makeText(this@HostListActivity, toastText, Toast.LENGTH_SHORT).show()
                        }
                        ok
                    },
                    onDelete = { id ->
                        val ok = store.delete(id)
                        refresh()
                        ok
                    },
                    onOpenOrigin = { origin -> openOrigin(origin) },
                    onOpenPairing = { url ->
                        startActivity(
                            Intent(this@HostListActivity, SessionWebViewActivity::class.java)
                                .putExtra(SessionWebViewActivity.EXTRA_PAIRING_URL, url),
                        )
                    },
                    onOpenUpdateSheet = {
                        if (updateSnapshot.phase !is AppUpdatePhase.Idle) {
                            showUpdateSheet = true
                        }
                    },
                    onDismissUpdateSheet = { showUpdateSheet = false },
                    onStartOrInstallUpdate = { manifest, method ->
                        val chosen = method ?: ApkInstallPolicy.preferredMethod()
                        showUpdateSheet = true
                        AppUpdateManager.startOrInstall(
                            activity = this@HostListActivity,
                            manifest = manifest,
                            preferredOrigin = preferredUpdateHostOrigin,
                            method = chosen,
                        )
                    },
                    onMoveUpdateToBackground = { AppUpdateManager.moveDownloadToBackground() },
                    onCancelUpdateDownload = { AppUpdateManager.cancelDownload(this@HostListActivity) },
                    onSkipUpdateVersion = { manifest -> AppUpdateManager.skipVersion(this@HostListActivity, manifest.versionCode) },
                    onOpenReleases = { AppUpdateHelper.openExternalUrl(this@HostListActivity, AppUpdateHelper.RELEASES_URL) },
                    onRootBack = { handleHostListBackPressed() },
                )
            }
        }
        exitLabel = BackHintView(findViewById(android.R.id.content), edgeToEdge = true)
    }

    override fun onStart() {
        super.onStart()
        AppUpdateManager.addListener(updateListener)
        AppUpdateManager.attachForegroundUi(this) {
            if (!isDestroyed && !isFinishing) showUpdateSheet = true
        }
    }

    override fun onStop() {
        AppUpdateManager.detachForegroundUi(this)
        AppUpdateManager.removeListener(updateListener)
        super.onStop()
    }

    override fun onResume() {
        super.onResume()
        if (!::store.isInitialized) return
        syncSystemBarIcons()
        // The session we just launched is still in front on the first pass; onPause clears this flag.
        if (awaitingSessionReturn) return
        renderHostListContent()
        refresh()
        refreshDiscoveries()
        scheduleEnginePrewarmIfNeeded()
        if (installReadyUpdateRequested) {
            installReadyUpdateRequested = false
            autoUpdateChecked = true
            val readyManifest = (updateSnapshot.phase as? AppUpdatePhase.ReadyToInstall)?.manifest
                ?: updateSnapshot.activeManifest
            if (readyManifest != null) {
                showUpdateSheet = true
                AppUpdateManager.startOrInstall(this, readyManifest, preferredUpdateHostOrigin)
            } else {
                checkForUpdates(manual = true)
            }
        } else if (openUpdateSheetRequested) {
            openUpdateSheetRequested = false
            if (updateSnapshot.phase !is AppUpdatePhase.Idle) {
                showUpdateSheet = true
            }
        } else if (openUpdateCheckRequested) {
            openUpdateCheckRequested = false
            autoUpdateChecked = true
            checkForUpdates(manual = true)
        } else if (!autoUpdateChecked) {
            autoUpdateChecked = true
            checkForUpdates(manual = false)
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        syncSystemBarIcons()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (!::store.isInitialized) return
        awaitingSessionReturn = false
        resetHostBack()
        consumeUpdateIntentFlags(intent)
        renderHostListContent()
    }

    override fun onPause() {
        awaitingSessionReturn = false
        cancelEnginePrewarm()
        resetHostBack()
        super.onPause()
    }

    private fun scheduleEnginePrewarmIfNeeded() {
        if (!HostListLaunchPolicy.shouldPrewarmEngine(
                hasSavedHosts = hosts.isNotEmpty(),
                runtimeInitialized = GeckoRuntimeHolder.isRuntimeInitialized(),
                prewarmAlreadyScheduled = enginePrewarmScheduled,
                isFinishingOrDestroyed = isFinishing || isDestroyed,
            )
        ) {
            return
        }
        enginePrewarmScheduled = true
        val postPrewarm = Runnable {
            enginePrewarmRunnable = null
            if (isFinishing || isDestroyed || GeckoRuntimeHolder.isRuntimeInitialized()) {
                enginePrewarmScheduled = false
                return@Runnable
            }
            val idleHandler = MessageQueue.IdleHandler {
                enginePrewarmIdleHandler = null
                enginePrewarmScheduled = false
                if (!isFinishing && !isDestroyed && !GeckoRuntimeHolder.isRuntimeInitialized()) {
                    LaunchTiming.mark("host_list_engine_prewarm")
                    BrowserEngineFactory.runtime(applicationContext)
                }
                false
            }
            enginePrewarmIdleHandler = idleHandler
            Looper.myQueue().addIdleHandler(idleHandler)
        }
        enginePrewarmRunnable = postPrewarm
        window.decorView.post(postPrewarm)
    }

    private fun cancelEnginePrewarm() {
        enginePrewarmRunnable?.let { window.decorView.removeCallbacks(it) }
        enginePrewarmRunnable = null
        enginePrewarmIdleHandler?.let { Looper.myQueue().removeIdleHandler(it) }
        enginePrewarmIdleHandler = null
        enginePrewarmScheduled = false
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (!hasFocus) resetHostBack()
    }

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_UP) resetHostBack()
        return super.dispatchTouchEvent(event)
    }

    private fun resetHostBack() {
        lastExitHintAtMs = null
        exitLabel?.dismiss()
    }

    private fun handleHostListBackPressed() {
        val now = SystemClock.elapsedRealtime()
        if (HostListBackPolicy.shouldMoveToBackground(lastExitHintAtMs, now)) {
            resetHostBack()
            moveTaskToBack(true)
        } else {
            lastExitHintAtMs = now
            val chinese = SessionLoadingCopy.isChinese(resources.configuration.locales[0].language)
            exitLabel?.showHint(SessionLoadingCopy.exitHint(chinese), now)
        }
    }

    /** Opens the most recently used host on a fresh launch when auto-connect is enabled. */
    private fun tryAutoConnect(): Boolean {
        if (openUpdateCheckRequested || openUpdateSheetRequested || installReadyUpdateRequested) return false
        if (intent?.getBooleanExtra(EXTRA_SKIP_AUTO_CONNECT, false) == true) return false
        if (store.shouldStayOnHostList()) return false
        if (!store.isAutoConnectLastHost()) return false
        val recent = store.autoConnectHost() ?: return false
        return try {
            openOrigin(recent.origin)
            true
        } catch (_: Exception) {
            false
        }
    }

    /** Reloads hosts and restarts the live probe batch (onResume, pull-to-refresh, rename/delete). */
    private fun refresh(userInitiated: Boolean = false) {
        reloadHosts()
        if (userInitiated) isRefreshing = true
        startProbes()
        if (userInitiated) refreshDiscoveries()
    }

    private fun reloadHosts() {
        hosts = store.getAll()
    }

    private fun startProbes() {
        val generation = ++probeGeneration
        activeBatch?.cancel()
        activeBatch = null
        val origins = hosts.flatMap { host -> host.effectiveRoutes().map { it.origin } }.distinct()
        if (origins.isEmpty()) {
            probeStates = emptyMap()
            isRefreshing = false
            return
        }
        probeStates = origins.associateWith { RouteProbe(RouteHealth.CHECKING) }
        val batch = probeClient.probeAll(origins) { origin, result ->
            mainHandler.post {
                // Stale callbacks from a cancelled/superseded batch are dropped here as well.
                if (generation != probeGeneration) return@post
                val state = when (result.outcome) {
                    ProbeOutcome.ONLINE -> RouteProbe(RouteHealth.ONLINE, result.latencyMs ?: 0L, result.fingerprint)
                    ProbeOutcome.OFFLINE -> RouteProbe(RouteHealth.OFFLINE)
                    ProbeOutcome.UNKNOWN -> probeStates[origin]?.takeIf { it.health == RouteHealth.ONLINE } ?: RouteProbe(RouteHealth.UNKNOWN)
                }
                probeStates = probeStates + (origin to state)
            }
        }
        activeBatch = batch
        // Dismiss the pull-to-refresh indicator only after every probe in this batch has settled.
        Thread({
            batch.await()
            mainHandler.post {
                if (generation == probeGeneration) isRefreshing = false
            }
        }, "dsh-probe-wait").apply { isDaemon = true }.start()
    }

    private fun openHostWithView(host: HostRecord, view: HostRouteView) {
        val canonical = HostUrlPolicy.normalizeHostOrigin(host.origin) ?: return
        val candidateEntry = if (view.overall == RouteHealth.ONLINE) {
            HostUrlPolicy.normalizeHostOrigin(view.activeOrigin)?.takeIf { active ->
                active != canonical &&
                    !store.isRevoked(active) &&
                    RouteAccess.candidate(host, active, store.findByOrigin(active))
            }
        } else {
            null
        }
        openOrigin(canonical, entryOrigin = candidateEntry)
    }

    private fun openOrigin(origin: String, entryOrigin: String? = null) {
        val normalized = HostUrlPolicy.normalizeHostOrigin(origin) ?: return
        val isNewHost = store.findByOrigin(normalized) == null
        val host = Uri.parse(normalized).host ?: normalized
        val defaultKind = if (HostUrlPolicy.isPrivateOrLoopbackHost(host)) HostRecord.KIND_LAN else HostRecord.KIND_GATEWAY
        store.upsertOrigin(normalized, defaultName = host, defaultKind = defaultKind)
        reloadHosts()
        val intent = Intent(this, SessionWebViewActivity::class.java)
            .putExtra(SessionWebViewActivity.EXTRA_ORIGIN, normalized)
            .putExtra(SessionWebViewActivity.EXTRA_NEW_HOST, isNewHost)
        if (!entryOrigin.isNullOrBlank() && entryOrigin != normalized) {
            intent.putExtra(SessionWebViewActivity.EXTRA_ENTRY_ORIGIN, entryOrigin)
        }
        startActivity(intent)
    }

    /** Refreshes optional route hints without delaying the live latency probes. */
    private fun refreshDiscoveries() {
        val snapshot = hosts.distinctBy { it.origin }
        if (snapshot.isEmpty()) return
        val appContext = applicationContext
        Thread({
            try {
                val store = HostStore(appContext)
                val discovery = DiscoveryClient(store)
                val before = store.getAll()
                for (host in snapshot) {
                    try {
                        discovery.discover(host.origin)
                    } catch (_: Exception) {
                        // Discovery is best-effort; keep the saved routes on failure.
                    }
                }
                val after = store.getAll()
                if (after != before) {
                    mainHandler.post {
                        if (isDestroyed) return@post
                        reloadHosts()
                        startProbes()
                    }
                }
            } catch (_: Exception) {
                // Ignore background discovery failures.
            }
        }, "dsh-host-discovery").start()
    }

    /** Non-blocking update check: never locks the screen with a modal checking dialog. */
    private fun checkForUpdates(manual: Boolean) {
        if (BuildConfig.DEBUG) {
            if (manual) {
                Toast.makeText(this, getString(R.string.update_debug_build_unavailable), Toast.LENGTH_LONG).show()
            }
            return
        }
        AppUpdateManager.checkForUpdates(
            context = this,
            manual = manual,
            preferredOrigin = preferredUpdateHostOrigin,
        ) { outcome ->
            if (isDestroyed || isFinishing) return@checkForUpdates
            when (outcome) {
                is ManualCheckOutcome.UpdateAvailable -> showUpdateSheet = true
                ManualCheckOutcome.UpToDate -> {
                    Toast.makeText(this, getString(R.string.update_up_to_date), Toast.LENGTH_SHORT).show()
                }
                ManualCheckOutcome.NoRelease -> {
                    Toast.makeText(this, getString(R.string.update_dialog_no_release_title), Toast.LENGTH_SHORT).show()
                }
                is ManualCheckOutcome.Failed -> {
                    Toast.makeText(this, AppUpdateHelper.updateCheckErrorMessage(this, outcome.error), Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    override fun onDestroy() {
        cancelEnginePrewarm()
        probeGeneration++
        activeBatch?.cancel()
        activeBatch = null
        if (::probeClient.isInitialized) probeClient.close()
        mainHandler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    companion object {
        /** Pass as true when returning to the list from a session so it never auto-opens the host again. */
        const val EXTRA_SKIP_AUTO_CONNECT = "skip_auto_connect"
        const val EXTRA_OPEN_UPDATE_CHECK = "open_update_check"
        const val EXTRA_OPEN_UPDATE_SHEET = "open_update_sheet"
        const val EXTRA_INSTALL_READY_UPDATE = "install_ready_update"
        const val EXTRA_UPDATE_HOST_ORIGIN = "update_host_origin"
        const val ACTION_OPEN_UPDATE_SHEET = "com.winlin926.dshcarry.action.OPEN_UPDATE_SHEET"
        const val ACTION_INSTALL_READY_UPDATE = "com.winlin926.dshcarry.action.INSTALL_READY_UPDATE"
    }
}

@Composable
private fun SecondaryPageTopBar(title: String, onBack: () -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(start = 4.dp, end = 16.dp, top = 8.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(onClick = onBack) {
            Icon(
                painter = painterResource(R.drawable.ic_arrow_back),
                contentDescription = stringResource(R.string.action_back),
                tint = MaterialTheme.colorScheme.onBackground,
                modifier = Modifier.size(22.dp),
            )
        }
        Spacer(Modifier.width(4.dp))
        Text(
            title,
            style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.Bold,
            color = MaterialTheme.colorScheme.onBackground,
        )
    }
}

@Composable
internal fun ManualConnectScreen(
    onBack: () -> Unit,
    onOpenPairing: (String) -> Unit,
    onOpenOrigin: (String) -> Unit,
) {
    val context = LocalContext.current
    val resources = context.resources
    var input by rememberSaveable { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    val submitInput: () -> Unit = {
        error = submitManualInput(input, onOpenPairing, onOpenOrigin, resources)
    }
    Column(
        modifier = Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background).imePadding(),
    ) {
        SecondaryPageTopBar(title = stringResource(R.string.hostlist_manual_dialog_title), onBack = onBack)
        Column(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Column(
                modifier = Modifier.fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(7.dp),
            ) {
                Text(
                    stringResource(R.string.hostlist_manual_dialog_label),
                    modifier = Modifier.padding(horizontal = 8.dp),
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Surface(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(16.dp),
                    color = MaterialTheme.colorScheme.surface,
                    border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                    tonalElevation = 0.dp,
                    shadowElevation = 0.dp,
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(end = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        BasicTextField(
                            value = input,
                            onValueChange = {
                                input = it
                                error = null
                            },
                            singleLine = true,
                            textStyle = MaterialTheme.typography.bodyLarge.copy(color = MaterialTheme.colorScheme.onSurface),
                            cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
                            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Go),
                            keyboardActions = KeyboardActions(onGo = { submitInput() }),
                            modifier = Modifier
                                .weight(1f)
                                .padding(start = 16.dp, end = 10.dp, top = 14.dp, bottom = 14.dp),
                            decorationBox = { innerTextField ->
                                Box {
                                    if (input.isEmpty()) {
                                        Text(
                                            stringResource(R.string.hostlist_manual_dialog_placeholder),
                                            style = MaterialTheme.typography.bodyLarge,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                    }
                                    innerTextField()
                                }
                            },
                        )
                        Spacer(Modifier.width(8.dp))
                        Surface(
                            onClick = {
                                try {
                                    val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                                    val clip = clipboard?.primaryClip
                                    if (clip != null && clip.itemCount > 0) {
                                        val pasted = clip.getItemAt(0).coerceToText(context)?.toString()?.trim().orEmpty()
                                        if (pasted.isNotEmpty()) {
                                            input = pasted
                                            error = null
                                        }
                                    }
                                } catch (_: Exception) {
                                    // Clipboard access can be unavailable while the app is not in the foreground.
                                }
                            },
                            shape = RoundedCornerShape(50),
                            color = MaterialTheme.colorScheme.surfaceVariant,
                            tonalElevation = 0.dp,
                        ) {
                            Text(
                                stringResource(R.string.action_paste),
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                                style = MaterialTheme.typography.labelMedium,
                                fontWeight = FontWeight.SemiBold,
                                color = MaterialTheme.colorScheme.onSurface,
                            )
                        }
                    }
                }
                error?.let { message ->
                    Text(
                        message,
                        modifier = Modifier.padding(horizontal = 8.dp),
                        color = MaterialTheme.colorScheme.error,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
                Text(
                    stringResource(R.string.hostlist_manual_hint),
                    modifier = Modifier.padding(horizontal = 8.dp),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Button(
                onClick = submitInput,
                modifier = Modifier.fillMaxWidth().height(52.dp),
                shape = RoundedCornerShape(14.dp),
            ) {
                Text(
                    stringResource(R.string.action_connect),
                    fontSize = 16.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }
    }
}

internal fun formatUpdateSize(bytes: Long): String = when {
    bytes >= 1024L * 1024L -> String.format(Locale.US, "%.1f MB", bytes / (1024.0 * 1024.0))
    bytes >= 1024L -> String.format(Locale.US, "%.1f KB", bytes / 1024.0)
    else -> "$bytes B"
}

internal fun releaseNotesForCurrentLocale(resources: Resources, manifest: UpdateManifest): String {
    val language = resources.configuration.locales[0].language.lowercase(Locale.ROOT)
    return if (language.startsWith("zh")) manifest.notes.zh else manifest.notes.en
}


/** Returns a localized error message, or null when the input was accepted and dispatched. */
private fun submitManualInput(
    rawInput: String,
    onOpenPairing: (String) -> Unit,
    onOpenOrigin: (String) -> Unit,
    resources: Resources,
): String? {
    val raw = rawInput.trim()
    if (raw.isEmpty()) return resources.getString(R.string.hostlist_error_empty)
    if (looksLikePairingAttempt(raw)) {
        val link = HostUrlPolicy.parsePairingUrl(raw)
            ?: return resources.getString(R.string.hostlist_error_invalid_pairing)
        onOpenPairing(link.url)
        return null
    }
    val candidate = if (raw.contains("://")) raw else {
        val guessedHost = runCatching { URI("http://$raw").host }.getOrNull()
        val guessedPort = runCatching { URI("http://$raw").port }.getOrDefault(-1)
        val useHttp = guessedHost != null && HostUrlPolicy.isPrivateOrLoopbackHost(guessedHost) && guessedPort != 443
        if (useHttp) "http://$raw" else "https://$raw"
    }
    val origin = HostUrlPolicy.normalizeHostOrigin(candidate)
        ?: return resources.getString(R.string.hostlist_error_invalid_address)
    onOpenOrigin(origin)
    return null
}

private fun looksLikePairingAttempt(raw: String): Boolean {
    val lower = raw.lowercase(Locale.ROOT)
    if (lower.startsWith("/pair") || lower.startsWith("#pair") || lower.startsWith("#v=")) return true
    if (lower.contains("/pair#") || lower.contains("/pair?") || lower.contains("#pair=") || lower.contains("ticket=")) return true
    return try {
        val uri = URI(raw)
        val path = uri.rawPath ?: ""
        val fragment = uri.rawFragment ?: ""
        path == "/pair" || path.endsWith("/pair") || fragment.contains("pair=") || fragment.contains("ticket=") || fragment.startsWith("v=")
    } catch (_: Exception) {
        false
    }
}

@Composable
internal fun DeleteDialog(host: HostRecord, onDismiss: () -> Unit, onConfirm: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = MaterialTheme.colorScheme.surface,
        tonalElevation = 0.dp,
        title = { Text(stringResource(R.string.hostlist_delete_dialog_title)) },
        text = {
            Text(stringResource(R.string.hostlist_delete_dialog_text, host.name))
        },
        confirmButton = {
            TextButton(
                onClick = onConfirm,
                colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error),
            ) {
                Text(stringResource(R.string.action_delete), color = MaterialTheme.colorScheme.error)
            }
        },
        dismissButton = {
            TextButton(
                onClick = onDismiss,
                colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurfaceVariant),
            ) { Text(stringResource(R.string.action_cancel)) }
        },
    )
}
