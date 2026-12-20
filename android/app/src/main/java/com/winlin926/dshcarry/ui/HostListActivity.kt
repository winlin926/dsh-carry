package com.winlin926.dshcarry.ui

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.app.Activity
import android.content.pm.PackageManager
import android.content.res.Resources
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.enableEdgeToEdge
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.winlin926.dshcarry.BuildConfig
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.data.HostStore
import com.winlin926.dshcarry.engine.LaunchTiming
import com.winlin926.dshcarry.engine.BrowserEngineFactory
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.RouteHealth
import com.winlin926.dshcarry.model.RouteProbe
import com.winlin926.dshcarry.model.effectiveRoutes
import com.winlin926.dshcarry.net.DiscoveryClient
import com.winlin926.dshcarry.net.HostProbeClient
import com.winlin926.dshcarry.net.HostProbeClient.ProbeBatch
import com.winlin926.dshcarry.net.ProbeOutcome
import com.winlin926.dshcarry.net.HostUrlPolicy
import com.winlin926.dshcarry.notify.NotificationMonitorService
import com.winlin926.dshcarry.notify.NotificationPrefs
import com.winlin926.dshcarry.update.ApkUpdateInstaller
import com.winlin926.dshcarry.update.InstallError
import com.winlin926.dshcarry.update.InstallResult
import com.winlin926.dshcarry.update.UpdateCheckError
import com.winlin926.dshcarry.update.UpdateCheckResult
import com.winlin926.dshcarry.update.UpdateChecker
import com.winlin926.dshcarry.update.UpdateManifest
import java.net.URI
import java.util.Locale

private sealed class ProbeUiState {
    object Checking : ProbeUiState()
    data class Online(val latencyMs: Long) : ProbeUiState()
    object Offline : ProbeUiState()
    object Unknown : ProbeUiState()
}

internal sealed interface UpdateUiState {
    data object Idle : UpdateUiState
    data object Checking : UpdateUiState
    data object UpToDate : UpdateUiState
    data object NoRelease : UpdateUiState
    data class Available(val manifest: UpdateManifest) : UpdateUiState
    data class Installing(val manifest: UpdateManifest, val progress: Int) : UpdateUiState
    data class InstallFailed(val manifest: UpdateManifest, val message: String) : UpdateUiState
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

class HostListActivity : ComponentActivity() {
    private lateinit var store: HostStore
    private lateinit var probeClient: HostProbeClient
    private val mainHandler = Handler(Looper.getMainLooper())
    private var hosts by mutableStateOf<List<HostRecord>>(emptyList())
    private var probeStates by mutableStateOf<Map<String, RouteProbe>>(emptyMap())
    private var autoConnectLastHost by mutableStateOf(false)
    private var backgroundKeepAlive by mutableStateOf(false)
    private var batteryOptimizationIgnored by mutableStateOf(false)
    private var activeBatch: ProbeBatch? = null
    private var probeGeneration = 0L
    private var contentRendered = false
    private var awaitingSessionReturn = false
    private var pendingKeepAliveEnable = false
    private var autoUpdateChecked = false
    private var updateCheckRunning = false
    private var pendingManualUpdateResult = false
    private var installRunning = false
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

    private val notificationPermissionLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        val shouldEnable = pendingKeepAliveEnable
        pendingKeepAliveEnable = false
        if (shouldEnable) {
            if (granted) {
                enableBackgroundKeepAlive()
            } else {
                backgroundKeepAlive = false
                Toast.makeText(this, getString(R.string.notify_permission_denied), Toast.LENGTH_SHORT).show()
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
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
        autoConnectLastHost = store.isAutoConnectLastHost()
        refreshBackgroundKeepAliveState()
        refreshBatteryOptimizationState()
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
                    autoConnectLastHost = autoConnectLastHost,
                    backgroundKeepAlive = backgroundKeepAlive,
                    batteryOptimizationIgnored = batteryOptimizationIgnored,
                    updateState = updateUiState,
                    showUpdateDialog = showUpdateDialog,
                    isRefreshing = isRefreshing,
                    versionName = BuildConfig.VERSION_NAME,
                    openManualSignal = openManualSignal,
                    onRefresh = { refresh(userInitiated = true) },
                    onAutoConnectChange = { enabled ->
                        store.setAutoConnectLastHost(enabled)
                        autoConnectLastHost = enabled
                    },
                    onBackgroundKeepAliveChange = { enabled -> updateBackgroundKeepAlive(enabled) },
                    onBatteryOptimizationClick = { openBatteryOptimizationSettings() },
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
                    onCheckUpdates = { checkForUpdates(manual = true) },
                    onDismissUpdateDialog = {
                        if (updateUiState !is UpdateUiState.Checking && updateUiState !is UpdateUiState.Installing) {
                            showUpdateDialog = false
                        }
                    },
                    onRetryUpdateCheck = { checkForUpdates(manual = true) },
                    onInstallUpdate = { manifest -> startInstall(manifest) },
                    onOpenReleases = { openReleasesPage() },
                )
            }
        }
    }

    override fun onResume() {
        super.onResume()
        if (!::store.isInitialized) return
        syncSystemBarIcons()
        refreshBatteryOptimizationState()
        refreshBackgroundKeepAliveState()
        // The session we just launched is still in front on the first pass; onPause clears this flag.
        if (awaitingSessionReturn) return
        renderHostListContent()
        refresh()
        refreshDiscoveries()
        if (!autoUpdateChecked) {
            autoUpdateChecked = true
            checkForUpdates(manual = false)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (!::store.isInitialized) return
        awaitingSessionReturn = false
        refreshBatteryOptimizationState()
        refreshBackgroundKeepAliveState()
        renderHostListContent()
    }

    override fun onPause() {
        awaitingSessionReturn = false
        super.onPause()
    }

    /** Opens the most recently used host on a fresh launch when auto-connect is enabled. */
    private fun tryAutoConnect(): Boolean {
        if (intent?.getBooleanExtra(EXTRA_SKIP_AUTO_CONNECT, false) == true) return false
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
        autoConnectLastHost = store.isAutoConnectLastHost()
        refreshBackgroundKeepAliveState()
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
        val host = Uri.parse(normalized).host ?: normalized
        val defaultKind = if (HostUrlPolicy.isPrivateOrLoopbackHost(host)) HostRecord.KIND_LAN else HostRecord.KIND_GATEWAY
        store.upsertOrigin(normalized, defaultName = host, defaultKind = defaultKind)
        reloadHosts()
        startActivity(
            Intent(this, SessionWebViewActivity::class.java)
                .putExtra(SessionWebViewActivity.EXTRA_ORIGIN, normalized),
        )
    }

    private fun refreshBackgroundKeepAliveState() {
        val prefs = NotificationPrefs(applicationContext)
        backgroundKeepAlive = prefs.getEnabled() && NotificationMonitorService.hasNotificationPermission(applicationContext)
    }

    private fun refreshBatteryOptimizationState() {
        batteryOptimizationIgnored = try {
            val powerManager = getSystemService(Context.POWER_SERVICE) as? PowerManager
            powerManager?.isIgnoringBatteryOptimizations(packageName) == true
        } catch (_: Exception) {
            false
        }
    }

    private fun updateBackgroundKeepAlive(enabled: Boolean) {
        if (!enabled) {
            pendingKeepAliveEnable = false
            NotificationMonitorService.stop(applicationContext)
            backgroundKeepAlive = false
            return
        }
        val runtimePermissionNeeded = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        if (runtimePermissionNeeded) {
            pendingKeepAliveEnable = true
            try {
                notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            } catch (_: Exception) {
                pendingKeepAliveEnable = false
                backgroundKeepAlive = false
                Toast.makeText(this, getString(R.string.notify_enable_failed), Toast.LENGTH_SHORT).show()
            }
            return
        }
        enableBackgroundKeepAlive()
    }

    private fun enableBackgroundKeepAlive() {
        val target = resolveKeepAliveTarget()
        if (target == null) {
            backgroundKeepAlive = false
            Toast.makeText(this, getString(R.string.hostlist_background_keepalive_no_host), Toast.LENGTH_SHORT).show()
            return
        }
        val enabled = NotificationMonitorService.enable(applicationContext, target.first, target.second)
        backgroundKeepAlive = enabled
        if (!enabled) {
            Toast.makeText(this, getString(R.string.notify_enable_failed), Toast.LENGTH_SHORT).show()
        }
    }

    private fun resolveKeepAliveTarget(): Pair<String, String>? {
        val records = store.getAll()
        val storedOrigin = NotificationPrefs(applicationContext).getHostOrigin()
        val record = storedOrigin?.let { origin -> records.firstOrNull { it.origin == origin } }
            ?: records.firstOrNull()
            ?: return null
        val name = record.name.trim().takeIf { it.isNotEmpty() }
            ?: Uri.parse(record.origin).host
            ?: record.origin
        return record.origin to name
    }

    private fun openBatteryOptimizationSettings() {
        try {
            startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
            return
        } catch (_: Exception) {
            // Some ROMs do not expose this screen; fall back to the app details page.
        }
        try {
            startActivity(
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                    .setData(Uri.fromParts("package", packageName, null)),
            )
        } catch (_: Exception) {
            Toast.makeText(this, getString(R.string.hostlist_battery_settings_unavailable), Toast.LENGTH_SHORT).show()
        }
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
        Thread({
            val result: UpdateCheckResult = try {
                UpdateChecker(appContext).checkBlocking(force = manual)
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
                        updateUiState = UpdateUiState.Failed(updateCheckErrorMessage(result.code))
                    }
                    is UpdateCheckResult.Throttled -> if (reportResult) updateUiState = UpdateUiState.UpToDate
                }
            }
        }, "dsh-update-check").start()
    }

    private fun updateCheckErrorMessage(code: UpdateCheckError): String = when (code) {
        UpdateCheckError.TIMEOUT -> getString(R.string.update_check_error_timeout)
        UpdateCheckError.NETWORK -> getString(R.string.update_check_error_network)
        UpdateCheckError.HTTP -> getString(R.string.update_check_error_http)
        UpdateCheckError.BLOCKED_URL, UpdateCheckError.TOO_MANY_REDIRECTS -> getString(R.string.update_check_error_blocked)
        UpdateCheckError.INVALID_MANIFEST, UpdateCheckError.RESPONSE_TOO_LARGE -> getString(R.string.update_check_error_invalid)
    }

    private fun installErrorMessage(code: InstallError): String = when (code) {
        InstallError.HASH_MISMATCH -> getString(R.string.update_install_error_checksum)
        InstallError.SIGNER_MISMATCH, InstallError.INSTALLED_SIGNER_UNAVAILABLE,
        InstallError.ARCHIVE_SIGNER_UNAVAILABLE -> getString(R.string.update_install_error_signer)
        InstallError.TOO_LARGE -> getString(R.string.update_install_error_too_large)
        InstallError.SIZE_MISMATCH -> getString(R.string.update_install_error_size)
        InstallError.NETWORK -> getString(R.string.update_install_error_network)
        InstallError.TIMEOUT -> getString(R.string.update_install_error_timeout)
        InstallError.HTTP -> getString(R.string.update_install_error_http)
        InstallError.BLOCKED_URL, InstallError.TOO_MANY_REDIRECTS -> getString(R.string.update_install_error_blocked)
        InstallError.PROVIDER_UNAVAILABLE, InstallError.INSTALLER_UNAVAILABLE -> getString(R.string.update_install_error_installer)
        InstallError.STORAGE -> getString(R.string.update_install_error_storage)
    }

    private fun startInstall(manifest: UpdateManifest) {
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
        Thread({
            val result: InstallResult = try {
                ApkUpdateInstaller(appContext).installBlocking(manifest) { progress ->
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
                    is InstallResult.Started -> {
                        updateUiState = UpdateUiState.Idle
                        showUpdateDialog = false
                        Toast.makeText(this, getString(R.string.update_install_started_toast), Toast.LENGTH_SHORT).show()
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
                        updateUiState = UpdateUiState.InstallFailed(manifest, installErrorMessage(result.code))
                    }
                }
            }
        }, "dsh-update-install").start()
    }

    private fun openReleasesPage() {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(RELEASES_URL)))
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, getString(R.string.toast_no_browser), Toast.LENGTH_SHORT).show()
        }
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
        private const val RELEASES_URL = "https://github.com/winlin926/dsh-carry/releases"
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun HostListScreen(
    hosts: List<HostRecord>,
    probeStates: Map<String, ProbeUiState>,
    autoConnectLastHost: Boolean,
    updateState: UpdateUiState,
    showUpdateDialog: Boolean,
    isRefreshing: Boolean,
    versionName: String,
    onRefresh: () -> Unit,
    onAutoConnectChange: (Boolean) -> Unit,
    onScan: () -> Unit,
    onOpenHost: (HostRecord) -> Unit,
    onRename: (String, String) -> Boolean,
    onDelete: (String) -> Boolean,
    onOpenOrigin: (String) -> Unit,
    onOpenPairing: (String) -> Unit,
    onCheckUpdates: () -> Unit,
    onDismissUpdateDialog: () -> Unit,
    onRetryUpdateCheck: () -> Unit,
    onInstallUpdate: (UpdateManifest) -> Unit,
    onOpenReleases: () -> Unit,
) {
    var page by rememberSaveable { mutableStateOf("list") }
    var manualParentPage by rememberSaveable { mutableStateOf("list") }
    var detailHostId by rememberSaveable { mutableStateOf<String?>(null) }
    var deleteTarget by remember { mutableStateOf<HostRecord?>(null) }
    val detailHost = hosts.firstOrNull { it.id == detailHostId }

    val navigateBack: () -> Unit = {
        page = if (page == "manual") manualParentPage else "list"
    }
    BackHandler(enabled = page != "list") { navigateBack() }
    LaunchedEffect(page, detailHostId, hosts) {
        if (page == "detail" && detailHost == null) {
            page = "list"
            detailHostId = null
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .systemBarsPadding(),
    ) {
        AnimatedContent(
            targetState = page,
            transitionSpec = {
                val forward = when {
                    initialState == "list" && targetState != "list" -> true
                    initialState != "list" && targetState == "list" -> false
                    initialState == "settings" && targetState == "manual" -> true
                    initialState == "manual" && targetState == "settings" -> false
                    else -> targetState != "list"
                }
                if (forward) {
                    (slideInHorizontally(tween(260)) { it } + fadeIn(tween(180))) togetherWith
                        (slideOutHorizontally(tween(260)) { -it / 3 } + fadeOut(tween(160)))
                } else {
                    (slideInHorizontally(tween(260)) { -it } + fadeIn(tween(180))) togetherWith
                        (slideOutHorizontally(tween(260)) { it } + fadeOut(tween(160)))
                }
            },
            modifier = Modifier.fillMaxSize(),
            label = "host-page-transition",
        ) { currentPage ->
        when (currentPage) {
            "settings" -> SettingsScreen(
                versionName = versionName,
                autoConnectLastHost = autoConnectLastHost,
                onAutoConnectChange = onAutoConnectChange,
                onManualEntry = {
                    manualParentPage = "settings"
                    page = "manual"
                },
                onCheckUpdates = onCheckUpdates,
                onBack = { page = "list" },
            )
            "manual" -> ManualConnectScreen(
                onBack = navigateBack,
                onOpenPairing = { url ->
                    page = "list"
                    onOpenPairing(url)
                },
                onOpenOrigin = { origin ->
                    page = "list"
                    onOpenOrigin(origin)
                },
            )
            "detail" -> detailHost?.let { host ->
                HostDetailScreen(
                    host = host,
                    onBack = { page = "list" },
                    onRename = onRename,
                    onDelete = { deleteTarget = host },
                )
            }
            else -> Column(modifier = Modifier.fillMaxSize()) {
                HostListTopBar(
                    hostCount = hosts.size,
                    onSettings = { page = "settings" },
                )
                if (hosts.isEmpty()) {
                    LazyColumn(
                        modifier = Modifier.weight(1f).fillMaxWidth(),
                        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 16.dp),
                        verticalArrangement = Arrangement.Center,
                    ) {
                        item(key = "empty") { EmptyContent() }
                    }
                    EmptyCtaDock(
                        onScan = onScan,
                        onManualEntry = {
                            manualParentPage = "list"
                            page = "manual"
                        },
                    )
                } else {
                    PullToRefreshBox(
                        isRefreshing = isRefreshing,
                        onRefresh = onRefresh,
                        modifier = Modifier.weight(1f).fillMaxWidth(),
                    ) {
                        LazyColumn(
                            modifier = Modifier.fillMaxSize(),
                            // 112dp tail keeps the last card clear of the bottom-right FAB at max scroll.
                            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 112.dp),
                            verticalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            items(hosts, key = { it.id }) { host ->
                                HostCard(
                                    host = host,
                                    probeState = probeStates[host.origin] ?: ProbeUiState.Checking,
                                    onClick = { onOpenHost(host) },
                                    onMore = {
                                        detailHostId = host.id
                                        page = "detail"
                                    },
                                )
                            }
                        }
                    }
                }
            }
        }
        }
        if (page == "list" && hosts.isNotEmpty()) {
            ExtendedFloatingActionButton(
                onClick = onScan,
                modifier = Modifier.align(Alignment.BottomEnd).padding(end = 20.dp, bottom = 20.dp),
                shape = RoundedCornerShape(16.dp),
                containerColor = MaterialTheme.colorScheme.primary,
                contentColor = MaterialTheme.colorScheme.onPrimary,
            ) {
                Icon(
                    painter = painterResource(R.drawable.ic_qr_scan),
                    contentDescription = null,
                    modifier = Modifier.size(22.dp),
                )
                Spacer(Modifier.width(10.dp))
                Text(
                    stringResource(R.string.hostlist_scan_add),
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }
    }

    deleteTarget?.let { target ->
        DeleteDialog(
            host = target,
            onDismiss = { deleteTarget = null },
            onConfirm = {
                val id = target.id
                deleteTarget = null
                onDelete(id)
                if (detailHostId == id) {
                    detailHostId = null
                    page = "list"
                }
            },
        )
    }

    if (showUpdateDialog) {
        UpdateDialog(
            state = updateState,
            onDismiss = onDismissUpdateDialog,
            onRetryCheck = onRetryUpdateCheck,
            onInstall = onInstallUpdate,
            onOpenReleases = onOpenReleases,
        )
    }
}

@Composable
private fun EmptyContent(modifier: Modifier = Modifier) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 16.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        // The rounded logo sits directly on the canvas: no extra gray plate, card, or shadow.
        Image(
            painter = painterResource(R.drawable.ic_dsh_logo_clean),
            contentDescription = stringResource(R.string.hostlist_logo_content_description),
            modifier = Modifier
                .size(104.dp)
                .clip(RoundedCornerShape(26.dp)),
        )
        Spacer(Modifier.height(14.dp))
        Text(
            stringResource(R.string.app_name),
            style = MaterialTheme.typography.headlineMedium,
            fontWeight = FontWeight.Bold,
            color = MaterialTheme.colorScheme.onBackground,
        )
        Spacer(Modifier.height(6.dp))
        Text(
            stringResource(R.string.hostlist_tagline),
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(24.dp))
        Surface(
            shape = RoundedCornerShape(16.dp),
            color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
            tonalElevation = 0.dp,
            shadowElevation = 0.dp,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(
                modifier = Modifier.padding(horizontal = 18.dp, vertical = 18.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                GuideStep("1", stringResource(R.string.hostlist_guide_step_1))
                GuideStep("2", stringResource(R.string.hostlist_guide_step_2))
                GuideStep("3", stringResource(R.string.hostlist_guide_step_3))
            }
        }
    }
}

/** Pinned empty-state CTA: full-width primary scan button with a quiet manual-entry link right below. */
@Composable
private fun EmptyCtaDock(
    onScan: () -> Unit,
    onManualEntry: () -> Unit,
) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 12.dp, bottom = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Button(
            onClick = onScan,
            modifier = Modifier.fillMaxWidth().height(52.dp),
            shape = RoundedCornerShape(14.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = MaterialTheme.colorScheme.primary,
                contentColor = MaterialTheme.colorScheme.onPrimary,
            ),
            contentPadding = PaddingValues(horizontal = 20.dp),
        ) {
            Icon(
                painter = painterResource(R.drawable.ic_qr_scan),
                contentDescription = null,
                modifier = Modifier.size(20.dp),
            )
            Spacer(Modifier.width(9.dp))
            Text(
                stringResource(R.string.hostlist_scan_add),
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold,
            )
        }
        TextButton(
            onClick = onManualEntry,
            colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onPrimaryContainer),
        ) {
            Text(
                stringResource(R.string.hostlist_manual_entry_button),
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.SemiBold,
            )
        }
    }
}

@Composable
private fun GuideStep(number: String, text: String) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Surface(
            shape = CircleShape,
            color = MaterialTheme.colorScheme.primary,
            modifier = Modifier.size(28.dp),
        ) {
            Box(contentAlignment = Alignment.Center) {
                Text(number, color = MaterialTheme.colorScheme.onPrimary, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold)
            }
        }
        Spacer(Modifier.width(12.dp))
        Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurface)
    }
}

@Composable
private fun HostListTopBar(
    hostCount: Int,
    onSettings: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(start = 20.dp, end = 4.dp, top = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            stringResource(R.string.app_name),
            style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.Bold,
            color = MaterialTheme.colorScheme.onBackground,
        )
        if (hostCount > 0) {
            Spacer(Modifier.width(10.dp))
            Surface(
                shape = RoundedCornerShape(50),
                color = MaterialTheme.colorScheme.surfaceVariant,
                tonalElevation = 0.dp,
            ) {
                Text(
                    pluralStringResource(R.plurals.hostlist_host_count, hostCount, hostCount),
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    fontWeight = FontWeight.Medium,
                )
            }
        }
        Spacer(Modifier.weight(1f))
        IconButton(onClick = onSettings) {
            Icon(
                painter = painterResource(R.drawable.ic_settings),
                contentDescription = stringResource(R.string.action_settings),
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(22.dp),
            )
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun HostCard(
    host: HostRecord,
    probeState: ProbeUiState,
    onClick: () -> Unit,
    onMore: () -> Unit,
) {
    val offline = probeState is ProbeUiState.Offline
    val container = if (offline) {
        lerp(MaterialTheme.colorScheme.surface, MaterialTheme.colorScheme.background, 0.26f)
    } else {
        MaterialTheme.colorScheme.surface
    }
    val borderColor = if (offline) {
        MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.85f)
    } else {
        MaterialTheme.colorScheme.outlineVariant
    }
    Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        colors = CardDefaults.cardColors(containerColor = container),
        border = BorderStroke(1.dp, borderColor),
        elevation = CardDefaults.cardElevation(defaultElevation = 0.dp),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .combinedClickable(
                    onLongClickLabel = stringResource(R.string.hostlist_card_menu_description, host.name),
                    onLongClick = onMore,
                    onClick = onClick,
                )
                .padding(start = 16.dp, end = 2.dp, top = 12.dp, bottom = 12.dp),
            verticalAlignment = Alignment.Top,
        ) {
            Column(modifier = Modifier.weight(1f).alpha(if (offline) 0.56f else 1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            host.name,
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Spacer(Modifier.height(3.dp))
                        Text(
                            displayHostAddress(host.origin),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    Spacer(Modifier.width(8.dp))
                    SourceBadge(host)
                }
                Spacer(Modifier.height(8.dp))
                ProbeStatus(probeState)
                Spacer(Modifier.height(4.dp))
                Text(
                    secondaryInfoText(host),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Spacer(Modifier.width(4.dp))
            // Separate click target: the horizontal overflow opens host details without opening the host.
            IconButton(onClick = onMore, modifier = Modifier.size(38.dp)) {
                Icon(
                    painter = painterResource(R.drawable.ic_more_horiz),
                    contentDescription = stringResource(R.string.hostlist_card_menu_description, host.name),
                    tint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.78f),
                    modifier = Modifier.size(22.dp),
                )
            }
        }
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

/** Full-screen pushed host details page, sharing the grouped settings visual language. */
@Composable
private fun HostDetailScreen(
    host: HostRecord,
    onBack: () -> Unit,
    onRename: (String, String) -> Boolean,
    onDelete: () -> Unit,
) {
    val context = LocalContext.current
    var draft by remember(host.id) { mutableStateOf(host.name) }
    val trimmed = draft.trim()
    val canSave = trimmed.isNotEmpty() && trimmed != host.name
    val saveName: () -> Unit = {
        if (canSave) {
            if (onRename(host.id, trimmed)) {
                draft = trimmed
                Toast.makeText(context, context.getString(R.string.host_detail_saved_toast), Toast.LENGTH_SHORT).show()
            } else {
                Toast.makeText(context, context.getString(R.string.hostlist_error_rename_failed), Toast.LENGTH_SHORT).show()
            }
        }
    }
    val fingerprint = host.fingerprint?.trim()?.takeIf { it.isNotEmpty() }?.take(8)?.uppercase(Locale.ROOT)
    Column(
        modifier = Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background),
    ) {
        SecondaryPageTopBar(title = stringResource(R.string.host_detail_title), onBack = onBack)
        Column(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(20.dp),
        ) {
            SettingsSection(title = stringResource(R.string.host_detail_section_name)) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    BasicTextField(
                        value = draft,
                        onValueChange = { draft = it },
                        singleLine = true,
                        textStyle = MaterialTheme.typography.bodyLarge.copy(
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onSurface,
                        ),
                        cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                        keyboardActions = KeyboardActions(onDone = { saveName() }),
                        modifier = Modifier.weight(1f).padding(vertical = 14.dp),
                    )
                    Spacer(Modifier.width(8.dp))
                    Button(
                        onClick = saveName,
                        enabled = canSave,
                        shape = RoundedCornerShape(50),
                        contentPadding = PaddingValues(horizontal = 13.dp, vertical = 0.dp),
                        modifier = Modifier.height(32.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = MaterialTheme.colorScheme.primary,
                            contentColor = MaterialTheme.colorScheme.onPrimary,
                            disabledContainerColor = MaterialTheme.colorScheme.primary.copy(alpha = 0.35f),
                            disabledContentColor = MaterialTheme.colorScheme.onPrimary,
                        ),
                    ) {
                        Text(
                            stringResource(R.string.action_save),
                            fontSize = 12.5.sp,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                }
            }
            SettingsSection(title = stringResource(R.string.host_detail_section_info)) {
                DetailInfoRow(
                    label = stringResource(R.string.host_detail_label_address),
                    value = host.origin,
                    monospace = true,
                    onClick = {
                        try {
                            val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                            clipboard?.setPrimaryClip(ClipData.newPlainText("host-origin", host.origin))
                            Toast.makeText(context, context.getString(R.string.host_detail_copied_toast), Toast.LENGTH_SHORT).show()
                        } catch (_: Exception) {
                            // Clipboard access can be unavailable while the app is not in the foreground.
                        }
                    },
                )
                DetailInfoRowDivider()
                DetailInfoRow(
                    label = stringResource(R.string.host_detail_label_kind),
                    value = hostRouteLabel(host),
                )
                if (fingerprint != null) {
                    DetailInfoRowDivider()
                    DetailInfoRow(
                        label = stringResource(R.string.host_detail_label_fingerprint),
                        value = fingerprint,
                        monospace = true,
                    )
                }
            }
            Surface(
                onClick = onDelete,
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(16.dp),
                color = MaterialTheme.colorScheme.surface,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                tonalElevation = 0.dp,
                shadowElevation = 0.dp,
            ) {
                Box(
                    modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        stringResource(R.string.hostlist_delete_action),
                        style = MaterialTheme.typography.bodyLarge,
                        fontWeight = FontWeight.Medium,
                        color = MaterialTheme.colorScheme.error,
                    )
                }
            }
        }
    }
}

@Composable
private fun DetailInfoRow(
    label: String,
    value: String,
    monospace: Boolean = false,
    onClick: (() -> Unit)? = null,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier)
            .heightIn(min = 48.dp)
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            label,
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Spacer(Modifier.width(12.dp))
        Text(
            value,
            modifier = Modifier.weight(1f),
            style = MaterialTheme.typography.bodyMedium.copy(
                fontFamily = if (monospace) FontFamily.Monospace else FontFamily.Default,
                fontSize = if (monospace) 12.5.sp else 14.sp,
            ),
            fontWeight = FontWeight.Medium,
            color = MaterialTheme.colorScheme.onSurface,
            textAlign = TextAlign.End,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun DetailInfoRowDivider() {
    HorizontalDivider(
        modifier = Modifier.padding(start = 16.dp),
        thickness = 1.dp,
        color = MaterialTheme.colorScheme.outlineVariant,
    )
}

@Composable
private fun hostRouteLabel(host: HostRecord): String {
    val hostName = Uri.parse(host.origin).host ?: ""
    val isPrivate = HostUrlPolicy.isPrivateOrLoopbackHost(hostName)
    return when {
        host.kind == HostRecord.KIND_SERVICE -> stringResource(R.string.hostlist_badge_relay)
        host.kind == HostRecord.KIND_LAN || isPrivate -> stringResource(R.string.hostlist_badge_lan)
        else -> stringResource(R.string.hostlist_badge_public)
    }
}

/** Full-screen grouped settings page: background canvas, pure-surface 16dp cards, no elevation. */
@Composable
private fun SettingsScreen(
    versionName: String,
    autoConnectLastHost: Boolean,
    onAutoConnectChange: (Boolean) -> Unit,
    onManualEntry: () -> Unit,
    onCheckUpdates: () -> Unit,
    onBack: () -> Unit,
) {
    Column(
        modifier = Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background),
    ) {
        SecondaryPageTopBar(title = stringResource(R.string.action_settings), onBack = onBack)
        Column(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(20.dp),
        ) {
            SettingsSection(title = stringResource(R.string.settings_section_connection)) {
                SettingsClickableRow(
                    iconRes = R.drawable.ic_link,
                    label = stringResource(R.string.hostlist_manual_entry_button),
                    onClick = onManualEntry,
                ) {
                    SettingsChevron()
                }
                SettingsRowDivider()
                SettingsSwitchRow(
                    iconRes = R.drawable.ic_auto_connect,
                    label = stringResource(R.string.hostlist_auto_connect_last_host),
                    checked = autoConnectLastHost,
                    onCheckedChange = onAutoConnectChange,
                )
            }
            SettingsSection(title = stringResource(R.string.settings_section_about)) {
                SettingsClickableRow(
                    iconRes = R.drawable.ic_update,
                    label = stringResource(R.string.hostlist_check_updates),
                    onClick = onCheckUpdates,
                ) {
                    Text(
                        stringResource(
                            R.string.settings_version_with_engine_label,
                            versionName,
                            BrowserEngineFactory.ENGINE_LABEL,
                        ),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Spacer(Modifier.width(4.dp))
                    SettingsChevron()
                }
            }
        }
    }
}

@Composable
private fun SettingsSection(
    title: String,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(7.dp),
    ) {
        Text(
            title,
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
            Column(modifier = Modifier.fillMaxWidth(), content = content)
        }
    }
}

@Composable
private fun SettingsIconBox(iconRes: Int) {
    Surface(
        modifier = Modifier.size(28.dp),
        shape = RoundedCornerShape(8.dp),
        color = MaterialTheme.colorScheme.surfaceVariant,
        tonalElevation = 0.dp,
    ) {
        Box(contentAlignment = Alignment.Center) {
            Icon(
                painter = painterResource(iconRes),
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.size(16.dp),
            )
        }
    }
}

@Composable
private fun SettingsClickableRow(
    iconRes: Int,
    label: String,
    onClick: () -> Unit,
    trailing: @Composable () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 54.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(start = 16.dp, end = 14.dp, top = 10.dp, bottom = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SettingsIconBox(iconRes)
        Spacer(Modifier.width(13.dp))
        Text(
            label,
            style = MaterialTheme.typography.bodyLarge,
            fontWeight = FontWeight.Medium,
            color = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.weight(1f),
        )
        Spacer(Modifier.width(8.dp))
        trailing()
    }
}

@Composable
private fun SettingsSwitchRow(
    iconRes: Int,
    label: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 54.dp)
            .toggleable(value = checked, role = Role.Switch, onValueChange = onCheckedChange)
            .padding(start = 16.dp, end = 14.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SettingsIconBox(iconRes)
        Spacer(Modifier.width(13.dp))
        Text(
            label,
            style = MaterialTheme.typography.bodyLarge,
            fontWeight = FontWeight.Medium,
            color = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.weight(1f),
        )
        Spacer(Modifier.width(8.dp))
        Switch(
            checked = checked,
            onCheckedChange = null,
            colors = dshSwitchColors(),
        )
    }
}

@Composable
private fun SettingsChevron() {
    Icon(
        painter = painterResource(R.drawable.ic_chevron_right),
        contentDescription = null,
        tint = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.size(16.dp),
    )
}

@Composable
private fun SettingsRowDivider() {
    HorizontalDivider(
        modifier = Modifier.padding(start = 48.dp),
        thickness = 1.dp,
        color = MaterialTheme.colorScheme.outlineVariant,
    )
}


@Composable
private fun ProbeStatus(state: ProbeUiState) {
    val text = when (state) {
        ProbeUiState.Checking -> stringResource(R.string.hostlist_status_checking)
        is ProbeUiState.Online -> stringResource(R.string.hostlist_status_online, state.latencyMs)
        ProbeUiState.Offline -> stringResource(R.string.hostlist_status_offline)
        ProbeUiState.Unknown -> stringResource(R.string.hostlist_status_unknown)
    }
    // colorScheme.secondary is exactly #16845C in light and #52C997 in dark.
    val color = if (state is ProbeUiState.Online) MaterialTheme.colorScheme.secondary else MaterialTheme.colorScheme.onSurfaceVariant
    Row(verticalAlignment = Alignment.CenterVertically) {
        if (state is ProbeUiState.Online || state is ProbeUiState.Offline || state is ProbeUiState.Unknown) {
            Box(modifier = Modifier.size(7.dp).clip(CircleShape).background(color))
            Spacer(Modifier.width(5.dp))
        }
        Text(text = text, style = MaterialTheme.typography.bodySmall, color = color, fontWeight = FontWeight.Medium)
    }
}

@Composable
private fun secondaryInfoText(host: HostRecord): String {
    val lastUsed = relativeLastUsed(host.lastUsedAt, System.currentTimeMillis())
    return stringResource(R.string.hostlist_last_used, lastUsed)
}

/** Relative "last used" label, recomputed on every recomposition/refresh. */
@Composable
private fun relativeLastUsed(timestamp: Long, now: Long): String {
    if (timestamp <= 0L) return stringResource(R.string.hostlist_last_used_never)
    val elapsed = now - timestamp
    return when {
        elapsed < MINUTE_MS -> stringResource(R.string.hostlist_relative_just_now)
        elapsed < HOUR_MS -> {
            val minutes = (elapsed / MINUTE_MS).toInt()
            pluralStringResource(R.plurals.hostlist_relative_minutes_ago, minutes, minutes)
        }
        elapsed < DAY_MS -> {
            val hours = (elapsed / HOUR_MS).toInt()
            pluralStringResource(R.plurals.hostlist_relative_hours_ago, hours, hours)
        }
        else -> {
            val days = (elapsed / DAY_MS).toInt()
            pluralStringResource(R.plurals.hostlist_relative_days_ago, days, days)
        }
    }
}

/** Cards show only host[:port]; the full origin stays visible and copyable in host details. */
private fun displayHostAddress(origin: String): String {
    return try {
        val uri = URI(origin)
        val host = uri.host ?: return origin
        val port = uri.port
        if (port >= 0) "$host:$port" else host
    } catch (_: Exception) {
        origin
    }
}

@Composable
private fun SourceBadge(host: HostRecord) {
    val hostName = Uri.parse(host.origin).host ?: ""
    val isPrivate = HostUrlPolicy.isPrivateOrLoopbackHost(hostName)
    val label: String
    val container: Color
    val contentColor: Color
    when {
        host.kind == HostRecord.KIND_SERVICE -> {
            label = stringResource(R.string.hostlist_badge_relay)
            container = MaterialTheme.colorScheme.secondaryContainer
            contentColor = MaterialTheme.colorScheme.onSecondaryContainer
        }
        host.kind == HostRecord.KIND_LAN || isPrivate -> {
            label = stringResource(R.string.hostlist_badge_lan)
            container = MaterialTheme.colorScheme.primaryContainer
            contentColor = MaterialTheme.colorScheme.onPrimaryContainer
        }
        else -> {
            label = stringResource(R.string.hostlist_badge_public)
            container = MaterialTheme.colorScheme.tertiaryContainer
            contentColor = MaterialTheme.colorScheme.onTertiaryContainer
        }
    }
    Surface(shape = RoundedCornerShape(50), color = container) {
        Text(
            label,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
            style = MaterialTheme.typography.labelSmall,
            color = contentColor,
            fontWeight = FontWeight.Medium,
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
            confirmLabel = stringResource(R.string.action_retry)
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
    val candidate = if (raw.contains("://")) raw else "https://$raw"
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
