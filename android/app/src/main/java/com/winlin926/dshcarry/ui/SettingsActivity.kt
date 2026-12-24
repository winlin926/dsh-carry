package com.winlin926.dshcarry.ui

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.winlin926.dshcarry.BuildConfig
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.data.AppThemeMode
import com.winlin926.dshcarry.data.AppThemeState
import com.winlin926.dshcarry.data.HostStore
import com.winlin926.dshcarry.engine.GeckoRuntimeHolder
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.RouteHealth
import com.winlin926.dshcarry.model.RouteProbe
import com.winlin926.dshcarry.model.effectiveRoutes
import com.winlin926.dshcarry.model.routeView
import com.winlin926.dshcarry.net.HostProbeClient
import com.winlin926.dshcarry.net.HostProbeClient.ProbeBatch
import com.winlin926.dshcarry.net.HostUrlPolicy
import com.winlin926.dshcarry.net.ProbeOutcome
import com.winlin926.dshcarry.notify.NotificationMonitorService
import com.winlin926.dshcarry.notify.NotificationPrefs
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

/** Full-screen native settings shared by both HostListActivity and SessionWebViewActivity. */
class SettingsActivity : ComponentActivity() {
    private lateinit var store: HostStore
    private lateinit var probeClient: HostProbeClient
    private val mainHandler = Handler(Looper.getMainLooper())

    private var fromSession = false
    private var hostOrigin: String? = null
    private var activeOrigin: String? = null

    private var hosts by mutableStateOf<List<HostRecord>>(emptyList())
    private var probeStates by mutableStateOf<Map<String, RouteProbe>>(emptyMap())
    private var probingRoutes by mutableStateOf(false)
    private var autoConnectLastHost by mutableStateOf(false)
    private var backgroundKeepAlive by mutableStateOf(false)
    private var batteryOptimizationIgnored by mutableStateOf(false)
    private var cacheBytes by mutableStateOf<Long?>(null)
    private var clearingCache by mutableStateOf(false)
    private var updateUiState by mutableStateOf<UpdateUiState>(UpdateUiState.Idle)
    private var showUpdateDialog by mutableStateOf(false)

    private var activeBatch: ProbeBatch? = null
    private var probeGeneration = 0L
    private var pendingKeepAliveEnable = false
    private var updateCheckRunning = false
    private var installRunning = false

    private val notificationPermissionLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        val shouldEnable = pendingKeepAliveEnable
        pendingKeepAliveEnable = false
        if (shouldEnable) {
            if (granted) enableBackgroundKeepAlive()
            else {
                backgroundKeepAlive = false
                Toast.makeText(this, getString(R.string.notify_permission_denied), Toast.LENGTH_SHORT).show()
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        AppThemeState.init(this)
        enableEdgeToEdge()
        syncSystemBarIcons()

        store = HostStore(applicationContext)
        probeClient = HostProbeClient()
        fromSession = intent?.getBooleanExtra(EXTRA_FROM_SESSION, false) == true
        hostOrigin = intent?.getStringExtra(EXTRA_HOST_ORIGIN)?.let { HostUrlPolicy.normalizeHostOrigin(it) }
        activeOrigin = intent?.getStringExtra(EXTRA_ACTIVE_ORIGIN)?.let { HostUrlPolicy.normalizeHostOrigin(it) }

        reloadState()
        refreshCacheSize()
        startRouteProbes()
        checkCachedUpdateQuietly()

        setContent {
            DshCarryTheme {
                val currentHost = resolveCurrentHost()
                SettingsScreen(
                    fromSession = fromSession,
                    hosts = hosts,
                    currentHost = currentHost,
                    activeOrigin = activeOrigin,
                    probeStates = probeStates,
                    probingRoutes = probingRoutes,
                    autoConnectLastHost = autoConnectLastHost,
                    backgroundKeepAlive = backgroundKeepAlive,
                    batteryOptimizationIgnored = batteryOptimizationIgnored,
                    themeMode = AppThemeState.mode,
                    cacheBytes = cacheBytes,
                    clearingCache = clearingCache,
                    updateState = updateUiState,
                    showUpdateDialog = showUpdateDialog,
                    onBack = { finish() },
                    onSwitchHost = {
                        setResult(RESULT_OK, Intent().putExtra(EXTRA_RESULT_ACTION, ACTION_OPEN_HOST_LIST))
                        finish()
                    },
                    onReprobeRoutes = { startRouteProbes() },
                    onSelectRoute = { chosenOrigin -> handleSelectRoute(chosenOrigin) },
                    onAutoConnectChange = { enabled ->
                        store.setAutoConnectLastHost(enabled)
                        if (enabled) store.setStayOnHostList(false)
                        autoConnectLastHost = enabled
                    },
                    onBackgroundKeepAliveChange = { enabled -> updateBackgroundKeepAlive(enabled) },
                    onBatteryOptimizationClick = { AppUpdateHelper.openBatteryOptimizationSettings(this) },
                    onThemeModeChange = { next -> applyThemeMode(next) },
                    onClearCache = { clearWebCache() },
                    onCheckUpdates = { checkForUpdates(manual = true) },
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
                    onOpenReleases = { AppUpdateHelper.openExternalUrl(this, AppUpdateHelper.RELEASES_URL) },
                    onOpenGithub = { AppUpdateHelper.openExternalUrl(this, AppUpdateHelper.REPOSITORY_URL) },
                )
            }
        }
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
        reloadState()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        syncSystemBarIcons()
    }

    override fun onDestroy() {
        probeGeneration++
        activeBatch?.cancel()
        activeBatch = null
        if (::probeClient.isInitialized) probeClient.close()
        mainHandler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    private fun reloadState() {
        hosts = store.getAll()
        autoConnectLastHost = store.isAutoConnectLastHost()
        val prefs = NotificationPrefs(applicationContext)
        backgroundKeepAlive = prefs.getEnabled() && NotificationMonitorService.hasNotificationPermission(applicationContext)
        batteryOptimizationIgnored = AppUpdateHelper.isBatteryOptimizationIgnored(this)
    }

    private fun resolveCurrentHost(): HostRecord? {
        val target = hostOrigin ?: activeOrigin
        if (target != null) {
            hosts.firstOrNull { it.origin == target || it.effectiveRoutes().any { r -> r.origin == target } }
                ?.let { return it }
        }
        return hosts.firstOrNull()
    }

    private fun startRouteProbes() {
        val generation = ++probeGeneration
        activeBatch?.cancel()
        activeBatch = null
        val targetHost = if (fromSession) resolveCurrentHost() else null
        val origins = if (targetHost != null) {
            targetHost.effectiveRoutes().map { it.origin }.distinct()
        } else {
            hosts.flatMap { it.effectiveRoutes().map { r -> r.origin } }.distinct()
        }
        if (origins.isEmpty()) {
            probeStates = emptyMap()
            probingRoutes = false
            return
        }
        probingRoutes = true
        probeStates = origins.associateWith { RouteProbe(RouteHealth.CHECKING) }
        val batch = probeClient.probeAll(origins) { origin, result ->
            mainHandler.post {
                if (generation != probeGeneration || isDestroyed) return@post
                val state = when (result.outcome) {
                    ProbeOutcome.ONLINE -> RouteProbe(RouteHealth.ONLINE, result.latencyMs ?: 0L)
                    ProbeOutcome.OFFLINE -> RouteProbe(RouteHealth.OFFLINE)
                    ProbeOutcome.UNKNOWN -> probeStates[origin]?.takeIf { it.health == RouteHealth.ONLINE } ?: RouteProbe(RouteHealth.UNKNOWN)
                }
                probeStates = probeStates + (origin to state)
            }
        }
        activeBatch = batch
        Thread({
            batch.await()
            mainHandler.post {
                if (generation == probeGeneration && !isDestroyed) probingRoutes = false
            }
        }, "dsh-settings-probe-wait").apply { isDaemon = true }.start()
    }

    private fun handleSelectRoute(chosenOrigin: String?) {
        val current = resolveCurrentHost() ?: return
        store.setPreferredRouteOrigin(current.id, chosenOrigin)
        hosts = store.getAll()
        val updated = resolveCurrentHost() ?: return
        val resolvedOrigin = chosenOrigin ?: updated.routeView(probeStates).activeOrigin
        if (fromSession && activeOrigin != null && resolvedOrigin != activeOrigin) {
            setResult(
                RESULT_OK,
                Intent()
                    .putExtra(EXTRA_RESULT_ACTION, ACTION_SWITCH_ROUTE)
                    .putExtra(EXTRA_RESULT_ROUTE_ORIGIN, resolvedOrigin),
            )
            finish()
        } else {
            val toastText = if (chosenOrigin == null) {
                getString(R.string.settings_route_saved_auto)
            } else {
                getString(R.string.settings_route_saved_manual)
            }
            Toast.makeText(this, toastText, Toast.LENGTH_SHORT).show()
        }
    }

    private fun applyThemeMode(mode: AppThemeMode) {
        AppThemeState.set(applicationContext, mode)
        GeckoRuntimeHolder.applyPreferredColorScheme(mode)
        syncSystemBarIcons()
    }

    private fun refreshCacheSize() {
        val appContext = applicationContext
        Thread({
            val bytes = GeckoRuntimeHolder.calculateWebCacheBytes(appContext)
            mainHandler.post {
                if (!isDestroyed) cacheBytes = bytes
            }
        }, "dsh-cache-size").apply { isDaemon = true }.start()
    }

    private fun clearWebCache() {
        if (clearingCache) return
        clearingCache = true
        val previous = cacheBytes ?: 0L
        GeckoRuntimeHolder.clearWebCaches(applicationContext) {
            if (isDestroyed) return@clearWebCaches
            clearingCache = false
            cacheBytes = 0L
            Toast.makeText(
                this,
                if (previous > 0L) {
                    getString(R.string.settings_clear_cache_done, formatCacheSize(previous))
                } else {
                    getString(R.string.settings_clear_cache_already_clean)
                },
                Toast.LENGTH_SHORT,
            ).show()
            refreshCacheSize()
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
        val target = resolveCurrentHost() ?: hosts.firstOrNull()
        if (target == null) {
            backgroundKeepAlive = false
            Toast.makeText(this, getString(R.string.hostlist_background_keepalive_no_host), Toast.LENGTH_SHORT).show()
            return
        }
        val name = target.name.trim().takeIf { it.isNotEmpty() } ?: Uri.parse(target.origin).host ?: target.origin
        val enabled = NotificationMonitorService.enable(applicationContext, target.origin, name)
        backgroundKeepAlive = enabled
        if (!enabled) {
            Toast.makeText(this, getString(R.string.notify_enable_failed), Toast.LENGTH_SHORT).show()
        }
    }

    private fun checkCachedUpdateQuietly() {
        if (BuildConfig.DEBUG) return
        val appContext = applicationContext
        val preferred = activeOrigin ?: hostOrigin
        Thread({
            val result = runCatching {
                UpdateChecker(appContext).checkBlocking(
                    force = false,
                    hostFallback = { AppUpdateHelper.fetchManifestFromPairedHosts(appContext, preferred) },
                )
            }.getOrNull()
            if (result is UpdateCheckResult.Available) {
                mainHandler.post {
                    if (!isDestroyed && updateUiState is UpdateUiState.Idle) {
                        updateUiState = UpdateUiState.Available(result.manifest)
                    }
                }
            }
        }, "dsh-settings-update-peek").apply { isDaemon = true }.start()
    }

    private fun checkForUpdates(manual: Boolean) {
        if (BuildConfig.DEBUG) {
            if (manual) {
                updateUiState = UpdateUiState.Failed(getString(R.string.update_debug_build_unavailable))
                showUpdateDialog = true
            }
            return
        }
        if (installRunning || updateCheckRunning) {
            if (manual) showUpdateDialog = true
            return
        }
        updateCheckRunning = true
        if (manual) {
            updateUiState = UpdateUiState.Checking
            showUpdateDialog = true
        }
        val appContext = applicationContext
        val preferred = activeOrigin ?: hostOrigin
        Thread({
            val result = try {
                UpdateChecker(appContext).checkBlocking(
                    force = manual,
                    hostFallback = { AppUpdateHelper.fetchManifestFromPairedHosts(appContext, preferred) },
                )
            } catch (_: Throwable) {
                UpdateCheckResult.Error(UpdateCheckError.NETWORK)
            }
            mainHandler.post {
                updateCheckRunning = false
                if (isDestroyed) return@post
                when (result) {
                    is UpdateCheckResult.Available -> {
                        updateUiState = UpdateUiState.Available(result.manifest)
                        showUpdateDialog = true
                    }
                    is UpdateCheckResult.UpToDate, is UpdateCheckResult.Throttled -> {
                        if (manual) updateUiState = UpdateUiState.UpToDate
                    }
                    UpdateCheckResult.NoPublishedRelease -> {
                        if (manual) updateUiState = UpdateUiState.NoRelease
                    }
                    is UpdateCheckResult.Error -> {
                        if (manual) {
                            updateUiState = UpdateUiState.Failed(AppUpdateHelper.updateCheckErrorMessage(this, result.code))
                        }
                    }
                }
            }
        }, "dsh-settings-update-check").start()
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
        val preferred = activeOrigin ?: hostOrigin
        Thread({
            val result = try {
                ApkUpdateInstaller(appContext).installBlocking(
                    manifest = manifest,
                    method = method,
                    lanDownloadProvider = { AppUpdateHelper.prepareLanApkDownload(appContext, preferred, manifest) },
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
        }, "dsh-settings-update-install").start()
    }

    companion object {
        const val EXTRA_FROM_SESSION = "from_session"
        const val EXTRA_HOST_ORIGIN = "host_origin"
        const val EXTRA_ACTIVE_ORIGIN = "active_origin"
        const val EXTRA_RESULT_ACTION = "result_action"
        const val EXTRA_RESULT_ROUTE_ORIGIN = "result_route_origin"
        const val ACTION_OPEN_HOST_LIST = "open_host_list"
        const val ACTION_SWITCH_ROUTE = "switch_route"
    }
}
