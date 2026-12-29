package com.winlin926.dshcarry.ui

import android.Manifest
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.lifecycleScope
import com.winlin926.dshcarry.BuildConfig
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.data.AppThemeMode
import com.winlin926.dshcarry.data.AppThemeState
import com.winlin926.dshcarry.data.HostStore
import com.winlin926.dshcarry.engine.GeckoRuntimeHolder
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.net.HostUrlPolicy
import com.winlin926.dshcarry.notify.NotificationMonitorService
import com.winlin926.dshcarry.notify.NotificationPrefs
import com.winlin926.dshcarry.update.ApkInstallPolicy
import com.winlin926.dshcarry.update.AppUpdateManager
import com.winlin926.dshcarry.update.AppUpdatePhase
import com.winlin926.dshcarry.update.AppUpdateSnapshot
import com.winlin926.dshcarry.update.ManualCheckOutcome
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Full-screen native settings shared by both HostListActivity and SessionWebViewActivity. */
class SettingsActivity : ComponentActivity() {
    private lateinit var store: HostStore
    private var hostOrigin: String? = null
    private var activeOrigin: String? = null

    private var notificationHost by mutableStateOf<HostRecord?>(null)
    private var multipleHosts by mutableStateOf(false)
    private var autoConnectLastHost by mutableStateOf(false)
    private var backgroundKeepAlive by mutableStateOf(false)
    private var notificationTarget by mutableStateOf<String?>(null)
    private var batteryOptimizationIgnored by mutableStateOf(false)
    private var cacheBytes by mutableStateOf<Long?>(null)
    private var clearingCache by mutableStateOf(false)
    private var updateSnapshot by mutableStateOf(AppUpdateManager.currentSnapshot())
    private var checkResult by mutableStateOf<Int?>(null)
    private var showUpdateSheet by mutableStateOf(false)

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
            if (granted) updateBackgroundKeepAlive(true)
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
        hostOrigin = intent?.getStringExtra(EXTRA_HOST_ORIGIN)?.let { HostUrlPolicy.normalizeHostOrigin(it) }
        activeOrigin = intent?.getStringExtra(EXTRA_ACTIVE_ORIGIN)?.let { HostUrlPolicy.normalizeHostOrigin(it) }

        refreshCacheSize()
        if (intent?.getBooleanExtra(EXTRA_OPEN_UPDATE, false) == true) {
            handleCheckUpdatesTap()
        } else if (!BuildConfig.DEBUG) {
            AppUpdateManager.checkForUpdates(this, activeOrigin ?: hostOrigin)
        }

        setContent {
            DshCarryTheme {
                SettingsScreen(
                    autoConnectLastHost = autoConnectLastHost,
                    backgroundKeepAlive = backgroundKeepAlive,
                    notificationTarget = when {
                        !multipleHosts -> null
                        backgroundKeepAlive -> notificationTarget
                        else -> notificationHost?.name
                    },
                    showBatteryHint = backgroundKeepAlive && !batteryOptimizationIgnored,
                    themeMode = AppThemeState.mode,
                    cacheBytes = cacheBytes,
                    clearingCache = clearingCache,
                    updateSnapshot = updateSnapshot,
                    checkResult = checkResult,
                    onBack = { finish() },
                    onAutoConnectChange = { enabled ->
                        store.setAutoConnectLastHost(enabled)
                        if (enabled) store.setStayOnHostList(false)
                        autoConnectLastHost = enabled
                    },
                    onBackgroundKeepAliveChange = ::updateBackgroundKeepAlive,
                    onBatteryOptimizationClick = { AppUpdateHelper.openBatteryOptimizationSettings(this) },
                    onThemeModeChange = ::applyThemeMode,
                    onClearCache = ::clearWebCache,
                    onCheckUpdates = ::handleCheckUpdatesTap,
                    onOpenGithub = { AppUpdateHelper.openExternalUrl(this, AppUpdateHelper.REPOSITORY_URL) },
                )
                if (showUpdateSheet) {
                    BackHandler {
                        if (updateSnapshot.phase is AppUpdatePhase.Downloading) AppUpdateManager.moveDownloadToBackground()
                        showUpdateSheet = false
                    }
                    AppUpdateBottomSheet(
                        phase = updateSnapshot.phase,
                        onDismiss = { showUpdateSheet = false },
                        onStartOrInstall = { manifest, method ->
                            AppUpdateManager.startOrInstall(
                                activity = this, manifest = manifest, preferredOrigin = activeOrigin ?: hostOrigin,
                                method = method ?: ApkInstallPolicy.preferredMethod(),
                            )
                        },
                        onMoveToBackground = { AppUpdateManager.moveDownloadToBackground() },
                        onCancelDownload = { AppUpdateManager.cancelDownload(this) },
                        onSkipVersion = { AppUpdateManager.skipVersion(this, it.versionCode) },
                        onOpenReleases = { AppUpdateHelper.openExternalUrl(this, AppUpdateHelper.RELEASES_URL) },
                    )
                }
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
        syncSystemBarIcons()
        reloadState()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        syncSystemBarIcons()
    }

    private fun reloadState() {
        val hosts = store.getAll()
        fun hostFor(origin: String) = hosts.firstOrNull { it.origin == origin } ?: hosts.firstOrNull { it.allows(origin) }
        multipleHosts = hosts.size > 1
        val current = hostOrigin ?: activeOrigin
        notificationHost = if (current == null) hosts.firstOrNull() else hostFor(current)
        autoConnectLastHost = store.isAutoConnectLastHost()
        val prefs = NotificationPrefs(applicationContext)
        notificationTarget = prefs.getHostOrigin()?.let(::hostFor)?.name ?: prefs.getHostName()
        backgroundKeepAlive = prefs.getEnabled() && NotificationMonitorService.hasNotificationPermission(applicationContext)
        batteryOptimizationIgnored = AppUpdateHelper.isBatteryOptimizationIgnored(this)
    }

    private fun applyThemeMode(mode: AppThemeMode) {
        AppThemeState.set(applicationContext, mode)
        GeckoRuntimeHolder.applyPreferredColorScheme(mode)
        syncSystemBarIcons()
    }

    private fun refreshCacheSize() {
        lifecycleScope.launch {
            cacheBytes = withContext(Dispatchers.IO) { GeckoRuntimeHolder.calculateWebCacheBytes(applicationContext) }
        }
    }

    private fun clearWebCache() {
        if (clearingCache) return
        clearingCache = true
        GeckoRuntimeHolder.clearWebCaches(applicationContext) { cleared ->
            if (isDestroyed) return@clearWebCaches
            if (!cleared) Toast.makeText(this, R.string.settings_clear_cache_failed, Toast.LENGTH_SHORT).show()
            clearingCache = false
            cacheBytes = null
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
        val target = notificationHost
        if (target == null) {
            backgroundKeepAlive = false
            Toast.makeText(this, R.string.hostlist_background_keepalive_no_host, Toast.LENGTH_SHORT).show()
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
        val origin = activeOrigin?.takeIf { target.allows(it) } ?: target.allowedRoutes.firstOrNull()?.origin
        backgroundKeepAlive = origin != null && NotificationMonitorService.enable(applicationContext, origin, target.name)
        if (backgroundKeepAlive) {
            notificationTarget = target.name
        } else {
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
        checkResult = null
        AppUpdateManager.checkForUpdates(this, activeOrigin ?: hostOrigin) { outcome ->
            if (isDestroyed || isFinishing) return@checkForUpdates
            when (outcome) {
                is ManualCheckOutcome.UpdateAvailable -> showUpdateSheet = true
                ManualCheckOutcome.UpToDate -> checkResult = R.string.update_dialog_up_to_date_title
                ManualCheckOutcome.NoRelease -> checkResult = R.string.update_dialog_no_release_title
                is ManualCheckOutcome.Failed -> {
                    Toast.makeText(this, AppUpdateHelper.updateCheckErrorMessage(this, outcome.error), Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    companion object {
        const val EXTRA_OPEN_UPDATE = "open_update"
        const val EXTRA_HOST_ORIGIN = "host_origin"
        const val EXTRA_ACTIVE_ORIGIN = "active_origin"
    }
}
