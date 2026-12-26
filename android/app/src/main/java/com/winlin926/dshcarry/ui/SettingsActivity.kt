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
import com.winlin926.dshcarry.update.ApkInstallPolicy
import com.winlin926.dshcarry.update.AppUpdateManager
import com.winlin926.dshcarry.update.AppUpdatePhase
import com.winlin926.dshcarry.update.AppUpdateSnapshot
import com.winlin926.dshcarry.update.InstallMethod
import com.winlin926.dshcarry.update.ManualCheckOutcome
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
    private var notificationTarget by mutableStateOf<String?>(null)
    private var batteryOptimizationIgnored by mutableStateOf(false)
    private var cacheBytes by mutableStateOf<Long?>(null)
    private var hasSwCaches by mutableStateOf(false)
    private var clearingCache by mutableStateOf(false)
    private var updateSnapshot by mutableStateOf(AppUpdateManager.currentSnapshot())
    private var showUpdateSheet by mutableStateOf(false)

    private var activeBatch: ProbeBatch? = null
    private var probeGeneration = 0L
    private var pendingKeepAliveEnable = false

    private val updateListener: (AppUpdateSnapshot) -> Unit = { next ->
        if (!isDestroyed) {
            updateSnapshot = next
            if (next.phase is AppUpdatePhase.Idle) {
                showUpdateSheet = false
            }
        }
    }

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
        if (intent?.getBooleanExtra(EXTRA_OPEN_UPDATE, false) == true) {
            handleCheckUpdatesTap()
        } else if (!BuildConfig.DEBUG) {
            AppUpdateManager.checkForUpdates(
                context = this,
                manual = false,
                preferredOrigin = activeOrigin ?: hostOrigin,
            )
        }

        setContent {
            DshCarryTheme {
                val currentHost = resolveCurrentHost()
                SettingsScreen(
                    fromSession = fromSession,
                    openRoutes = intent.getBooleanExtra(EXTRA_OPEN_ROUTES, false) && currentHost != null,
                    hosts = hosts,
                    currentHost = currentHost,
                    activeOrigin = activeOrigin,
                    probeStates = probeStates,
                    probingRoutes = probingRoutes,
                    autoConnectLastHost = autoConnectLastHost,
                    backgroundKeepAlive = backgroundKeepAlive,
                    notificationTarget = if (hosts.size > 1) {
                        if (backgroundKeepAlive) notificationTarget else currentHost?.name
                    } else null,
                    batteryOptimizationIgnored = batteryOptimizationIgnored,
                    themeMode = AppThemeState.mode,
                    cacheBytes = cacheBytes,
                    clearingCache = clearingCache,
                    updateSnapshot = updateSnapshot,
                    showUpdateSheet = showUpdateSheet,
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
                    onCheckUpdates = { handleCheckUpdatesTap() },
                    onDismissUpdateSheet = { showUpdateSheet = false },
                    onStartOrInstallUpdate = { manifest, method ->
                        val chosen = method ?: ApkInstallPolicy.preferredMethod()
                        showUpdateSheet = true
                        AppUpdateManager.startOrInstall(
                            activity = this,
                            manifest = manifest,
                            preferredOrigin = activeOrigin ?: hostOrigin,
                            method = chosen,
                        )
                    },
                    onMoveUpdateToBackground = { AppUpdateManager.moveDownloadToBackground() },
                    onCancelUpdateDownload = { AppUpdateManager.cancelDownload(this) },
                    onSkipUpdateVersion = { manifest -> AppUpdateManager.skipVersion(this, manifest.versionCode) },
                    onOpenReleases = { AppUpdateHelper.openExternalUrl(this, AppUpdateHelper.RELEASES_URL) },
                    onOpenGithub = { AppUpdateHelper.openExternalUrl(this, AppUpdateHelper.REPOSITORY_URL) },
                )
            }
        }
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
        notificationTarget = hosts.firstOrNull { it.origin == prefs.getHostOrigin() }?.name ?: prefs.getHostName()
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
                    ProbeOutcome.ONLINE -> RouteProbe(RouteHealth.ONLINE, result.latencyMs ?: 0L, result.fingerprint)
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
        // Returning to Auto should never reload an active conversation just to improve latency.
        if (fromSession && chosenOrigin != null && activeOrigin != null && chosenOrigin != activeOrigin) {
            setResult(
                RESULT_OK,
                Intent()
                    .putExtra(EXTRA_RESULT_ACTION, ACTION_SWITCH_ROUTE)
                    .putExtra(EXTRA_RESULT_ROUTE_ORIGIN, chosenOrigin),
            )
            finish()
        } else if (intent.getBooleanExtra(EXTRA_OPEN_ROUTES, false)) {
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
            val swPresent = GeckoRuntimeHolder.hasStoredSwCaches(appContext)
            mainHandler.post {
                if (!isDestroyed) {
                    cacheBytes = bytes
                    hasSwCaches = swPresent
                }
            }
        }, "dsh-cache-size").apply { isDaemon = true }.start()
    }

    private fun clearWebCache() {
        if (clearingCache) return
        clearingCache = true
        val previous = cacheBytes ?: 0L
        val hadSwCache = hasSwCaches
        GeckoRuntimeHolder.clearWebCaches(applicationContext) {
            if (isDestroyed) return@clearWebCaches
            clearingCache = false
            cacheBytes = 0L
            Toast.makeText(
                this,
                when {
                    previous > 0L -> getString(R.string.settings_clear_cache_done, formatCacheSize(previous))
                    hadSwCache -> getString(R.string.settings_clear_cache_done_generic)
                    else -> getString(R.string.settings_clear_cache_already_clean)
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
        if (enabled) notificationTarget = name
        backgroundKeepAlive = enabled
        if (!enabled) {
            Toast.makeText(this, getString(R.string.notify_enable_failed), Toast.LENGTH_SHORT).show()
        }
    }

    private fun handleCheckUpdatesTap() {
        if (BuildConfig.DEBUG) {
            Toast.makeText(this, getString(R.string.update_debug_build_unavailable), Toast.LENGTH_LONG).show()
            return
        }
        val phase = updateSnapshot.phase
        if (phase !is AppUpdatePhase.Idle) {
            showUpdateSheet = true
            return
        }
        if (updateSnapshot.checking) return
        AppUpdateManager.checkForUpdates(
            context = this,
            manual = true,
            preferredOrigin = activeOrigin ?: hostOrigin,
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

    companion object {
        const val EXTRA_OPEN_ROUTES = "open_routes"
        const val EXTRA_OPEN_UPDATE = "open_update"
        const val EXTRA_FROM_SESSION = "from_session"
        const val EXTRA_HOST_ORIGIN = "host_origin"
        const val EXTRA_ACTIVE_ORIGIN = "active_origin"
        const val EXTRA_RESULT_ACTION = "result_action"
        const val EXTRA_RESULT_ROUTE_ORIGIN = "result_route_origin"
        const val ACTION_OPEN_HOST_LIST = "open_host_list"
        const val ACTION_SWITCH_ROUTE = "switch_route"
    }
}
