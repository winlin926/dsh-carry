package com.winlin926.dshcarry.ui

import android.app.Activity
import android.app.ActivityOptions
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.lifecycleScope
import com.winlin926.dshcarry.BuildConfig
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.data.AppThemeState
import com.winlin926.dshcarry.data.HostStore
import com.winlin926.dshcarry.engine.GeckoRuntimeHolder
import com.winlin926.dshcarry.engine.LaunchTiming
import com.winlin926.dshcarry.engine.ParkedSession
import com.winlin926.dshcarry.engine.SessionNetworkMonitor
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRouteView
import com.winlin926.dshcarry.net.DiscoveryClient
import com.winlin926.dshcarry.net.PairingLaunch
import com.winlin926.dshcarry.net.RouteAccess
import com.winlin926.dshcarry.update.ApkInstallPolicy
import com.winlin926.dshcarry.update.AppUpdateManager
import com.winlin926.dshcarry.update.AppUpdatePhase
import com.winlin926.dshcarry.update.AppUpdateSnapshot
import com.winlin926.dshcarry.update.ManualCheckOutcome
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject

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

internal enum class HostListBack {
    RETURN_TO_SESSION, SHOW_HINT, BACKGROUND;

    companion object {
        fun decide(picking: Boolean, lastHintAtMs: Long?, nowMs: Long) = when {
            picking -> RETURN_TO_SESSION
            SessionBackPolicy.isWithinExitWindow(lastHintAtMs, nowMs) -> BACKGROUND
            else -> SHOW_HINT
        }
    }
}

/** A translucent picker keeps the session visible without moving selection into the browser. */
class HostPickerActivity : HostListActivity() {
    companion object {
        const val ACTION_CURRENT_HOST = "current_host"
        const val ACTION_HOST_REMOVED = "host_removed"
        const val ACTION_SWITCH_ROUTE = "switch_route"
        const val EXTRA_CONNECTION_MODE = "connection_mode"

        fun intent(context: Context, hostId: String) = Intent(context, HostPickerActivity::class.java)
            .putExtra(HostListActivity.EXTRA_PICK_FOR_HOST, hostId)
            .putExtra(HostListActivity.EXTRA_SKIP_AUTO_CONNECT, true)
    }
}

open class HostListActivity : ComponentActivity() {
    private val pickingFor get() = intent.getStringExtra(EXTRA_PICK_FOR_HOST)
    private val displayPrefs by lazy { getSharedPreferences("dsh_carry_app_prefs", MODE_PRIVATE) }
    private var grid by mutableStateOf(false)
    private lateinit var store: HostStore
    private val probes = RouteProbes(this, ::updateDiscovery)
    private val networkMonitor by lazy {
        SessionNetworkMonitor(this, Handler(mainLooper), { false }) { probes.start(hosts, fresh = true) }
    }
    private var hosts by mutableStateOf<List<HostRecord>>(emptyList())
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
        if (!store.isReadable()) Toast.makeText(this, R.string.hostlist_error_read_failed, Toast.LENGTH_LONG).show()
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
        if (source.getBooleanExtra(EXTRA_OPEN_MANUAL, false)) {
            openManualSignal++
        }
        source.getStringExtra(EXTRA_UPDATE_HOST_ORIGIN)?.trim()?.takeIf { it.isNotEmpty() }?.let {
            preferredUpdateHostOrigin = it
        }
    }

    private fun renderHostListContent() {
        if (contentRendered) return
        contentRendered = true
        setContent {
            DshOverlayTheme {
                DeviceScreen(
                    hosts = hosts,
                    currentId = pickingFor,
                    grid = grid,
                    onToggleLayout = {
                        grid = !grid
                        displayPrefs.edit().putBoolean(KEY_DEVICE_GRID, grid).apply()
                    },
                    probes = probes,
                    updateSnapshot = updateSnapshot,
                    showUpdateSheet = showUpdateSheet,
                    isRefreshing = isRefreshing && probes.checking,
                    openManualSignal = openManualSignal,
                    onRefresh = { refresh(userInitiated = true) },
                    onOpenSettings = {
                        val current = pickingFor?.let { id -> hosts.firstOrNull { it.id == id } }
                        startActivity(Intent(this@HostListActivity, SettingsActivity::class.java)
                            .putExtra(SettingsActivity.EXTRA_HOST_ORIGIN, current?.origin))
                    },
                    onScan = { qrScanLauncher.launch(Intent(this@HostListActivity, QrScanActivity::class.java)) },
                    onOpenHost = ::openHostWithView,
                    onRename = { id, name ->
                        val ok = store.rename(id, name)
                        if (ok) reloadHosts()
                        else Toast.makeText(this, R.string.hostlist_error_rename_failed, Toast.LENGTH_SHORT).show()
                        ok
                    },
                    onSelectMode = { id, mode ->
                        if (id == pickingFor) {
                            // The live session checks for drafts and transfers before committing a new mode.
                            setResult(RESULT_OK, Intent(HostPickerActivity.ACTION_SWITCH_ROUTE)
                                .putExtra(HostPickerActivity.EXTRA_CONNECTION_MODE, mode.wire))
                            finish()
                        } else if (store.setConnectionMode(id, mode)) {
                            refresh()
                        } else {
                            Toast.makeText(this, R.string.connection_save_failed, Toast.LENGTH_SHORT).show()
                        }
                    },
                    onDelete = { id ->
                        val ok = store.delete(id)
                        if (ok && id == pickingFor) {
                            setResult(RESULT_OK, Intent(HostPickerActivity.ACTION_HOST_REMOVED))
                            finish()
                        } else if (ok) refresh()
                        else Toast.makeText(this, R.string.hostlist_error_delete_failed, Toast.LENGTH_SHORT).show()
                        ok
                    },
                    onOpenOrigin = { origin ->
                        if (pickingFor != null && store.findByOriginOrRoute(origin)?.id == pickingFor) finish()
                        else openOrigin(origin)
                    },
                    onOpenPairing = { PairingLaunch.start(this@HostListActivity, it) },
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
                    onOpenReleases = { AppUpdateHelper.openExternalUrl(this@HostListActivity, AppUpdateHelper.RELEASES_URL) },
                    onRootBack = ::handleHostListBackPressed,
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
        networkMonitor.stop()
        probes.cancel()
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
        networkMonitor.start()
        grid = displayPrefs.getBoolean(KEY_DEVICE_GRID, false)
        renderHostListContent()
        refresh()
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
                    GeckoRuntimeHolder.getOrCreate(applicationContext)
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
        when (HostListBack.decide(pickingFor != null, lastExitHintAtMs, now)) {
            HostListBack.RETURN_TO_SESSION -> finish()
            HostListBack.BACKGROUND -> {
                resetHostBack()
                moveTaskToBack(true)
            }
            HostListBack.SHOW_HINT -> {
                lastExitHintAtMs = now
                val chinese = SessionLoadingCopy.isChinese(resources.configuration.locales[0].language)
                exitLabel?.showHint(SessionLoadingCopy.exitHint(chinese), now)
            }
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

    private fun refresh(userInitiated: Boolean = false) {
        reloadHosts()
        isRefreshing = userInitiated
        probes.start(hosts, fresh = userInitiated)
    }

    private fun reloadHosts() {
        hosts = store.getAll()
    }

    private fun openHostWithView(host: HostRecord, view: HostRouteView) {
        if (host.id == pickingFor) {
            setResult(RESULT_OK, Intent(HostPickerActivity.ACTION_CURRENT_HOST))
            finish()
            return
        }
        val candidateEntry = view.fastest?.route?.origin?.takeIf { active ->
            active != host.origin && !store.isRevoked(active) &&
                RouteAccess.candidate(host, active, store.findByOrigin(active)) != null
        }
        openOrigin(host.origin, entryOrigin = candidateEntry)
    }

    private fun openOrigin(origin: String, entryOrigin: String? = null) {
        val intent = Intent(this, SessionWebViewActivity::class.java)
            .putExtra(SessionWebViewActivity.EXTRA_ORIGIN, origin)
        if (entryOrigin != null) intent.putExtra(SessionWebViewActivity.EXTRA_ENTRY_ORIGIN, entryOrigin)
        if (pickingFor != null) {
            // Deliver the selection to the existing singleTop session, removing only the picker.
            intent.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
        val reuse = pickingFor != null || ParkedSession.holds(origin)
        val options = if (reuse) ActivityOptions.makeCustomAnimation(this, 0, 0).toBundle() else null
        startActivity(intent, options)
    }

    private fun updateDiscovery(host: HostRecord, document: JSONObject) {
        lifecycleScope.launch {
            val updated = withContext(Dispatchers.IO) { DiscoveryClient(store).update(host, document) } ?: return@launch
            if (updated == host || !lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.STARTED)) return@launch
            reloadHosts()
            hosts.firstOrNull { it.id == updated.id }?.let { probes.extend(listOf(it)) }
        }
    }

    /** Non-blocking update check: never locks the screen with a modal checking dialog. */
    private fun checkForUpdates(manual: Boolean) {
        if (BuildConfig.DEBUG) {
            if (manual) {
                Toast.makeText(this, getString(R.string.update_debug_build_unavailable), Toast.LENGTH_LONG).show()
            }
            return
        }
        if (!manual) return AppUpdateManager.checkForUpdates(this, preferredUpdateHostOrigin)
        AppUpdateManager.checkForUpdates(this, preferredUpdateHostOrigin) { outcome ->
            if (isDestroyed || isFinishing) return@checkForUpdates
            when (outcome) {
                is ManualCheckOutcome.UpdateAvailable -> showUpdateSheet = true
                ManualCheckOutcome.UpToDate -> {
                    Toast.makeText(this, R.string.update_dialog_up_to_date_title, Toast.LENGTH_SHORT).show()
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
        probes.close()
        super.onDestroy()
    }

    companion object {
        private const val KEY_DEVICE_GRID = "device_grid"
        const val EXTRA_PICK_FOR_HOST = "pick_for_host"
        /** Pass as true when returning to the list from a session so it never auto-opens the host again. */
        const val EXTRA_SKIP_AUTO_CONNECT = "skip_auto_connect"
        const val EXTRA_OPEN_MANUAL = "open_manual"
        const val EXTRA_OPEN_UPDATE_CHECK = "open_update_check"
        const val EXTRA_OPEN_UPDATE_SHEET = "open_update_sheet"
        const val EXTRA_INSTALL_READY_UPDATE = "install_ready_update"
        const val EXTRA_UPDATE_HOST_ORIGIN = "update_host_origin"
        const val ACTION_OPEN_UPDATE_SHEET = "com.winlin926.dshcarry.action.OPEN_UPDATE_SHEET"
        const val ACTION_INSTALL_READY_UPDATE = "com.winlin926.dshcarry.action.INSTALL_READY_UPDATE"
    }
}
