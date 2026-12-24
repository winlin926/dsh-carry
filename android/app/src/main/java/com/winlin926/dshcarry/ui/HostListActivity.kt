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
import com.winlin926.dshcarry.engine.LaunchTiming
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.RouteHealth
import com.winlin926.dshcarry.model.RouteProbe
import com.winlin926.dshcarry.model.effectiveRoutes
import com.winlin926.dshcarry.net.DiscoveryClient
import com.winlin926.dshcarry.net.HostProbeClient
import com.winlin926.dshcarry.net.HostProbeClient.ProbeBatch
import com.winlin926.dshcarry.net.HostUrlPolicy
import com.winlin926.dshcarry.net.ProbeOutcome
import com.winlin926.dshcarry.update.ApkInstallEvent
import com.winlin926.dshcarry.update.ApkInstallPolicy
import com.winlin926.dshcarry.update.ApkInstallSessionBus
import com.winlin926.dshcarry.update.ApkUpdateInstaller
import com.winlin926.dshcarry.update.InstallError
import com.winlin926.dshcarry.update.InstallMethod
import com.winlin926.dshcarry.update.InstallResult
import com.winlin926.dshcarry.update.UpdateCheckError
import com.winlin926.dshcarry.update.UpdateCheckResult
import com.winlin926.dshcarry.update.UpdateChecker
import com.winlin926.dshcarry.update.UpdateManifest
import java.net.URI
import java.util.Locale

internal sealed interface UpdateUiState {
    data object Idle : UpdateUiState
    data object Checking : UpdateUiState
    data object UpToDate : UpdateUiState
    data object NoRelease : UpdateUiState
    data class Available(val manifest: UpdateManifest) : UpdateUiState
    data class Installing(val manifest: UpdateManifest, val progress: Int) : UpdateUiState
    data class InstallFailed(
        val manifest: UpdateManifest,
        val message: String,
        val retryMethod: InstallMethod? = null,
        val showBrowserFallback: Boolean = true,
    ) : UpdateUiState
    data class Failed(val message: String) : UpdateUiState
}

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
    private var preferredUpdateHostOrigin: String? = null
    private var updateCheckRunning = false
    private var pendingManualUpdateResult = false
    private var installRunning = false
    private var lastExitHintAtMs: Long? = null
    private var exitLabel: BackHintView? = null
    private var updateUiState by mutableStateOf<UpdateUiState>(UpdateUiState.Idle)
    private var showUpdateDialog by mutableStateOf(false)
    private var isRefreshing by mutableStateOf(false)
    private var openManualSignal by mutableStateOf(0)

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
        openUpdateCheckRequested = intent?.getBooleanExtra(EXTRA_OPEN_UPDATE_CHECK, false) == true
        preferredUpdateHostOrigin = intent?.getStringExtra(EXTRA_UPDATE_HOST_ORIGIN)?.trim()?.takeIf { it.isNotEmpty() }
        // Fresh launch: open the last host before attaching the list UI; render it only if we stay or return.
        if (savedInstanceState == null && tryAutoConnect()) {
            awaitingSessionReturn = true
            overridePendingTransition(0, 0)
            return
        }
        renderHostListContent()
    }

    private fun renderHostListContent() {
        if (contentRendered) return
        contentRendered = true
        setContent {
            DshCarryTheme {
                HostListRedesigned(
                    hosts = hosts,
                    probeStates = probeStates,
                    updateState = updateUiState,
                    showUpdateDialog = showUpdateDialog,
                    isRefreshing = isRefreshing,
                    openManualSignal = openManualSignal,
                    onRefresh = { refresh(userInitiated = true) },
                    onOpenSettings = {
                        startActivity(Intent(this@HostListActivity, SettingsActivity::class.java))
                    },
                    onScan = { qrScanLauncher.launch(Intent(this@HostListActivity, QrScanActivity::class.java)) },
                    onOpenHost = { host -> openOrigin(host.origin) },
                    onRename = { id, name ->
                        val ok = store.rename(id, name)
                        if (ok) refresh()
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
                    onDismissUpdateDialog = {
                        if (updateUiState !is UpdateUiState.Checking && updateUiState !is UpdateUiState.Installing) {
                            showUpdateDialog = false
                        }
                    },
                    onRetryUpdateCheck = { checkForUpdates(manual = true) },
                    onInstallUpdate = { manifest ->
                        val method = (updateUiState as? UpdateUiState.InstallFailed)?.retryMethod
                            ?: ApkInstallPolicy.preferredMethod()
                        startInstall(manifest, method)
                    },
                    onOpenReleases = { AppUpdateHelper.openExternalUrl(this@HostListActivity, AppUpdateHelper.RELEASES_URL) },
                    onRootBack = { handleHostListBackPressed() },
                )
            }
        }
        exitLabel = BackHintView(findViewById(android.R.id.content), edgeToEdge = true)
    }

    override fun onStart() {
        super.onStart()
        ApkInstallSessionBus.attachForeground(this) { event -> handleInstallEvent(event) }
    }

    override fun onStop() {
        ApkInstallSessionBus.detachForeground(this)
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
        if (openUpdateCheckRequested) {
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
        if (intent.getBooleanExtra(EXTRA_OPEN_UPDATE_CHECK, false)) {
            openUpdateCheckRequested = true
        }
        intent.getStringExtra(EXTRA_UPDATE_HOST_ORIGIN)?.trim()?.takeIf { it.isNotEmpty() }?.let {
            preferredUpdateHostOrigin = it
        }
        renderHostListContent()
    }

    override fun onPause() {
        awaitingSessionReturn = false
        resetHostBack()
        super.onPause()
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
        if (intent?.getBooleanExtra(EXTRA_SKIP_AUTO_CONNECT, false) == true) return false
        if (store.shouldStayOnHostList()) return false
        if (!store.isAutoConnectLastHost()) return false
        val recent = store.getAll().firstOrNull() ?: return false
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
                    ProbeOutcome.ONLINE -> RouteProbe(RouteHealth.ONLINE, result.latencyMs ?: 0L)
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

    private fun openOrigin(origin: String) {
        val normalized = HostUrlPolicy.normalizeHostOrigin(origin) ?: return
        val isNewHost = store.findByOrigin(normalized) == null
        val host = Uri.parse(normalized).host ?: normalized
        val defaultKind = if (HostUrlPolicy.isPrivateOrLoopbackHost(host)) HostRecord.KIND_LAN else HostRecord.KIND_GATEWAY
        store.upsertOrigin(normalized, defaultName = host, defaultKind = defaultKind)
        reloadHosts()
        startActivity(
            Intent(this, SessionWebViewActivity::class.java)
                .putExtra(SessionWebViewActivity.EXTRA_ORIGIN, normalized)
                .putExtra(SessionWebViewActivity.EXTRA_NEW_HOST, isNewHost),
        )
    }

    /** Refreshes optional route hints without delaying the live latency probes. */
    private fun refreshDiscoveries() {
        val origins = hosts.map { it.origin }.distinct()
        if (origins.isEmpty()) return
        val appContext = applicationContext
        Thread({
            try {
                val store = HostStore(appContext)
                val before = store.getAll()
                for (origin in origins) {
                    try {
                        DiscoveryClient(store).discover(origin)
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

    /** Manual checks always show a result dialog; automatic checks are silent unless an update exists. */
    private fun checkForUpdates(manual: Boolean) {
        if (BuildConfig.DEBUG) {
            // The debug APK is signed with the local debug key and can never replace a signed release.
            if (manual) {
                updateUiState = UpdateUiState.Failed(getString(R.string.update_debug_build_unavailable))
                showUpdateDialog = true
            }
            return
        }
        if (installRunning) return
        if (updateCheckRunning) {
            if (manual) {
                pendingManualUpdateResult = true
                updateUiState = UpdateUiState.Checking
                showUpdateDialog = true
            }
            return
        }
        updateCheckRunning = true
        if (manual) {
            pendingManualUpdateResult = true
            updateUiState = UpdateUiState.Checking
            showUpdateDialog = true
        }
        val appContext = applicationContext
        val preferredOrigin = preferredUpdateHostOrigin
        Thread({
            val result: UpdateCheckResult = try {
                UpdateChecker(appContext).checkBlocking(
                    force = manual,
                    hostFallback = { AppUpdateHelper.fetchManifestFromPairedHosts(appContext, preferredOrigin) },
                )
            } catch (_: Throwable) {
                UpdateCheckResult.Error(UpdateCheckError.NETWORK)
            }
            mainHandler.post {
                updateCheckRunning = false
                if (isDestroyed) return@post
                val reportResult = pendingManualUpdateResult
                pendingManualUpdateResult = false
                when (result) {
                    is UpdateCheckResult.Available -> {
                        updateUiState = UpdateUiState.Available(result.manifest)
                        showUpdateDialog = true
                    }
                    is UpdateCheckResult.UpToDate -> if (reportResult) updateUiState = UpdateUiState.UpToDate
                    UpdateCheckResult.NoPublishedRelease -> if (reportResult) updateUiState = UpdateUiState.NoRelease
                    is UpdateCheckResult.Error -> if (reportResult) {
                        updateUiState = UpdateUiState.Failed(AppUpdateHelper.updateCheckErrorMessage(this, result.code))
                    }
                    is UpdateCheckResult.Throttled -> if (reportResult) updateUiState = UpdateUiState.UpToDate
                }
            }
        }, "dsh-update-check").start()
    }

    private fun handleInstallEvent(event: ApkInstallEvent) {
        if (isDestroyed || isFinishing) return
        when (event) {
            is ApkInstallEvent.PendingUserAction -> Unit
            is ApkInstallEvent.Succeeded -> {
                installRunning = false
                updateUiState = UpdateUiState.Idle
                showUpdateDialog = false
            }
            is ApkInstallEvent.Aborted -> {
                installRunning = false
                if (updateUiState is UpdateUiState.Installing) {
                    updateUiState = UpdateUiState.Idle
                    showUpdateDialog = false
                }
            }
            is ApkInstallEvent.Failed -> {
                installRunning = false
                val manifest = event.manifest ?: return
                updateUiState = UpdateUiState.InstallFailed(
                    manifest = manifest,
                    message = AppUpdateHelper.sessionFailureMessage(this, event.reason),
                    retryMethod = ApkInstallPolicy.alternateMethod(event.method),
                    showBrowserFallback = true,
                )
                showUpdateDialog = true
            }
        }
    }

    private fun startInstall(
        manifest: UpdateManifest,
        method: InstallMethod = ApkInstallPolicy.preferredMethod(),
    ) {
        if (BuildConfig.DEBUG) {
            updateUiState = UpdateUiState.Failed(getString(R.string.update_debug_build_unavailable))
            showUpdateDialog = true
            return
        }
        if (installRunning || updateCheckRunning) return
        installRunning = true
        showUpdateDialog = true
        updateUiState = UpdateUiState.Installing(manifest, 0)
        val appContext = applicationContext
        val preferredOrigin = preferredUpdateHostOrigin
        Thread({
            val result: InstallResult = try {
                ApkUpdateInstaller(appContext).installBlocking(
                    manifest = manifest,
                    method = method,
                    lanDownloadProvider = { AppUpdateHelper.prepareLanApkDownload(appContext, preferredOrigin, manifest) },
                ) { progress ->
                    mainHandler.post {
                        if (!isDestroyed && updateUiState is UpdateUiState.Installing) {
                            updateUiState = UpdateUiState.Installing(manifest, progress)
                        }
                    }
                }
            } catch (_: Throwable) {
                InstallResult.Failed(InstallError.STORAGE)
            }
            mainHandler.post {
                installRunning = false
                if (isDestroyed) return@post
                when (result) {
                    is InstallResult.SessionCommitted -> {
                        updateUiState = UpdateUiState.Idle
                        showUpdateDialog = false
                        Toast.makeText(this, getString(R.string.update_install_started_toast), Toast.LENGTH_SHORT).show()
                    }
                    is InstallResult.LaunchIntentReady -> {
                        if (AppUpdateHelper.launchApkInstallerFromActivity(this, result.launchIntent)) {
                            updateUiState = UpdateUiState.Idle
                            showUpdateDialog = false
                            Toast.makeText(this, getString(R.string.update_install_started_toast), Toast.LENGTH_SHORT).show()
                        } else {
                            updateUiState = UpdateUiState.InstallFailed(
                                manifest = manifest,
                                message = AppUpdateHelper.installErrorMessage(this, InstallError.INSTALLER_UNAVAILABLE),
                                retryMethod = ApkInstallPolicy.alternateMethod(method),
                                showBrowserFallback = true,
                            )
                        }
                    }
                    is InstallResult.NeedsInstallPermission -> {
                        updateUiState = UpdateUiState.Available(manifest)
                        Toast.makeText(this, getString(R.string.update_install_permission_toast), Toast.LENGTH_LONG).show()
                        try {
                            startActivity(result.permissionIntent)
                        } catch (_: Exception) {
                            Toast.makeText(this, getString(R.string.update_install_settings_unavailable), Toast.LENGTH_SHORT).show()
                        }
                    }
                    is InstallResult.Failed -> {
                        updateUiState = UpdateUiState.InstallFailed(
                            manifest = manifest,
                            message = AppUpdateHelper.installErrorMessage(this, result.code),
                            retryMethod = null,
                            showBrowserFallback = true,
                        )
                    }
                }
            }
        }, "dsh-update-install").start()
    }

    override fun onDestroy() {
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
        const val EXTRA_UPDATE_HOST_ORIGIN = "update_host_origin"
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

@Composable
internal fun UpdateDialog(
    state: UpdateUiState,
    onDismiss: () -> Unit,
    onRetryCheck: () -> Unit,
    onInstall: (UpdateManifest) -> Unit,
    onOpenReleases: () -> Unit,
) {
    val resources = LocalContext.current.resources
    var title: String
    var body: String
    var confirmLabel: String? = null
    var confirmAction: (() -> Unit)? = null
    var dismissLabel: String? = null
    var dismissAction: (() -> Unit)? = null
    var progress: Int? = null
    when (state) {
        UpdateUiState.Idle -> return
        UpdateUiState.Checking -> {
            title = stringResource(R.string.update_dialog_checking_title)
            body = stringResource(R.string.update_dialog_checking_text)
        }
        UpdateUiState.UpToDate -> {
            title = stringResource(R.string.update_dialog_up_to_date_title)
            body = stringResource(R.string.update_up_to_date)
            confirmLabel = stringResource(R.string.action_ok)
            confirmAction = onDismiss
        }
        UpdateUiState.NoRelease -> {
            title = stringResource(R.string.update_dialog_no_release_title)
            body = stringResource(R.string.update_dialog_no_release_text)
            confirmLabel = stringResource(R.string.update_dialog_open_releases)
            confirmAction = {
                onOpenReleases()
                onDismiss()
            }
            dismissLabel = stringResource(R.string.action_close)
            dismissAction = onDismiss
        }
        is UpdateUiState.Available -> {
            val manifest = state.manifest
            title = stringResource(R.string.update_available_title)
            body = stringResource(
                R.string.update_dialog_available_text,
                manifest.versionName,
                manifest.versionCode,
                formatUpdateSize(manifest.size),
            ) + "\n\n" + releaseNotesForCurrentLocale(resources, manifest)
            confirmLabel = stringResource(R.string.update_dialog_install_action)
            confirmAction = { onInstall(manifest) }
            dismissLabel = stringResource(R.string.update_later_action)
            dismissAction = onDismiss
        }
        is UpdateUiState.Installing -> {
            val currentProgress = state.progress.coerceIn(0, 100)
            progress = currentProgress
            title = stringResource(R.string.update_install_progress_title)
            body = if (currentProgress >= 100) {
                stringResource(R.string.update_install_verifying_text)
            } else {
                stringResource(R.string.update_install_progress_text, state.manifest.versionName, currentProgress)
            }
        }
        is UpdateUiState.InstallFailed -> {
            title = stringResource(R.string.update_failed_title)
            body = state.message
            confirmLabel = if (state.retryMethod != null) {
                stringResource(R.string.update_install_fallback_action)
            } else {
                stringResource(R.string.action_retry)
            }
            confirmAction = { onInstall(state.manifest) }
            dismissLabel = stringResource(R.string.action_close)
            dismissAction = onDismiss
        }
        is UpdateUiState.Failed -> {
            title = stringResource(R.string.update_check_failed_title)
            body = state.message
            confirmLabel = stringResource(R.string.action_retry)
            confirmAction = onRetryCheck
            dismissLabel = stringResource(R.string.action_close)
            dismissAction = onDismiss
        }
    }
    val busy = state is UpdateUiState.Checking || state is UpdateUiState.Installing
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        containerColor = MaterialTheme.colorScheme.surface,
        tonalElevation = 0.dp,
        title = { Text(title, fontWeight = FontWeight.SemiBold) },
        text = {
            Column {
                if (progress != null) {
                    LinearProgressIndicator(
                        progress = { progress.coerceIn(0, 100) / 100f },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Spacer(Modifier.height(14.dp))
                }
                Text(
                    body,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                if (state is UpdateUiState.InstallFailed && state.showBrowserFallback) {
                    Spacer(Modifier.height(10.dp))
                    TextButton(
                        onClick = {
                            onOpenReleases()
                            onDismiss()
                        },
                        colors = ButtonDefaults.textButtonColors(
                            contentColor = MaterialTheme.colorScheme.onPrimaryContainer,
                        ),
                    ) {
                        Text(stringResource(R.string.update_install_browser_fallback))
                    }
                }
            }
        },
        confirmButton = {
            val label = confirmLabel
            val action = confirmAction
            if (label != null && action != null) {
                TextButton(
                    onClick = action,
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onPrimaryContainer),
                ) { Text(label) }
            }
        },
        dismissButton = {
            val label = dismissLabel
            val action = dismissAction
            if (label != null && action != null) {
                TextButton(
                    onClick = action,
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurfaceVariant),
                ) { Text(label) }
            }
        },
    )
}

private fun formatUpdateSize(bytes: Long): String = when {
    bytes >= 1024L * 1024L -> String.format(Locale.US, "%.1f MiB", bytes / (1024.0 * 1024.0))
    bytes >= 1024L -> String.format(Locale.US, "%.1f KiB", bytes / 1024.0)
    else -> "$bytes B"
}

private fun releaseNotesForCurrentLocale(resources: Resources, manifest: UpdateManifest): String {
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
