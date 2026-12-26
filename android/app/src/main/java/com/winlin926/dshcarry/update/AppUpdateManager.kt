package com.winlin926.dshcarry.update

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.widget.Toast
import com.winlin926.dshcarry.BuildConfig
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.ui.AppUpdateHelper
import java.lang.ref.WeakReference
import java.util.concurrent.CopyOnWriteArraySet

/** Process-wide update phase shared across HostListActivity, SettingsActivity, and the download service. */
sealed interface AppUpdatePhase {
    data object Idle : AppUpdatePhase

    data class Available(
        val manifest: UpdateManifest,
        val partialBytes: Long = 0L,
        /** True when the user cancelled this download: HostList keeps a visible retry entry. */
        val cancelled: Boolean = false,
    ) : AppUpdatePhase

    data class Downloading(
        val manifest: UpdateManifest,
        val downloadedBytes: Long,
        val totalBytes: Long,
        val percent: Int,
        val inBackground: Boolean = false,
        val preparingOnHost: Boolean = false,
    ) : AppUpdatePhase {
        val waitingLabel: Int? get() = when {
            preparingOnHost -> R.string.update_preparing_on_host
            downloadedBytes <= 0L -> R.string.update_connecting_download
            else -> null
        }
    }

    data class Verifying(val manifest: UpdateManifest) : AppUpdatePhase

    data class ReadyToInstall(val manifest: UpdateManifest) : AppUpdatePhase

    data class InstallFailed(
        val manifest: UpdateManifest,
        val message: String,
        val retryMethod: InstallMethod? = null,
        val showBrowserFallback: Boolean = true,
    ) : AppUpdatePhase
}

/** Immutable UI snapshot observed by Activities for non-blocking inline progress and BottomSheet state. */
data class AppUpdateSnapshot(
    val checking: Boolean = false,
    val availableManifest: UpdateManifest? = null,
    val phase: AppUpdatePhase = AppUpdatePhase.Idle,
) {
    val activeManifest: UpdateManifest?
        get() = when (val current = phase) {
            is AppUpdatePhase.Available -> current.manifest
            is AppUpdatePhase.Downloading -> current.manifest
            is AppUpdatePhase.Verifying -> current.manifest
            is AppUpdatePhase.ReadyToInstall -> current.manifest
            is AppUpdatePhase.InstallFailed -> current.manifest
            AppUpdatePhase.Idle -> availableManifest
        }
}

/** Transient outcome for manual check requests (no blocking modal dialog). */
sealed interface ManualCheckOutcome {
    data class UpdateAvailable(val manifest: UpdateManifest) : ManualCheckOutcome
    data object UpToDate : ManualCheckOutcome
    data object NoRelease : ManualCheckOutcome
    data class Failed(val error: UpdateCheckError) : ManualCheckOutcome
}

/**
 * Process-wide coordinator for non-blocking update checks, background resumable APK downloads,
 * and OEM-safe PackageInstaller installation.
 */
object AppUpdateManager {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val lock = Any()
    private val listeners = CopyOnWriteArraySet<(AppUpdateSnapshot) -> Unit>()

    @Volatile
    private var snapshot: AppUpdateSnapshot = AppUpdateSnapshot()

    @Volatile
    private var initialized = false

    private var checkRunning = false
    private var activeDownload: UpdateTransfer? = null
    private data class InstallSession(val id: Int, val manifest: UpdateManifest)
    private var installSession: InstallSession? = null
    private var showInstallFailure = false

    internal fun isActive(id: Long): Boolean = synchronized(lock) { activeDownload?.id == id }

    private var foregroundUiActivity: WeakReference<Activity>? = null
    private var sheetExpandHandler: (() -> Unit)? = null

    fun currentSnapshot(): AppUpdateSnapshot = snapshot

    /** Called once from DshCarryApplication main process to clean upgraded APKs or restore disk progress. */
    fun init(context: Context) {
        if (initialized) return
        val appContext = context.applicationContext ?: context
        synchronized(lock) {
            if (initialized) return
            initialized = true
        }
        Thread({
            restoreFromDisk(appContext)
        }, "dsh-update-restore").apply { isDaemon = true }.start()
    }

    private fun restoreFromDisk(appContext: Context) {
        val store = AppUpdateStore(appContext)
        val cached = store.loadCachedManifest() ?: return
        val installedCode = runCatching { UpdateChecker.installedVersionCode(appContext) }.getOrNull() ?: return
        if (installedCode >= cached.versionCode) {
            store.clearCachedManifest()
            ApkUpdateInstaller.cleanupAllStaleUpdates(appContext)
            ApkUpdateDownloadService.cancelReadyNotification(appContext)
            return
        }
        val installer = ApkUpdateInstaller(appContext)
        val ready = installer.findVerifiedReadyApk(cached)
        if (ready != null) {
            updateSnapshot {
                if (it.phase !is AppUpdatePhase.Idle) return@updateSnapshot it
                it.copy(
                    availableManifest = cached,
                    phase = AppUpdatePhase.ReadyToInstall(cached),
                )
            }
            return
        }
        val partial = installer.partialDownloadBytes(cached)
        if (partial > 0L) {
            updateSnapshot {
                if (it.phase !is AppUpdatePhase.Idle) return@updateSnapshot it
                it.copy(
                    availableManifest = cached,
                    phase = AppUpdatePhase.Available(cached, partialBytes = partial),
                )
            }
        }
    }

    fun addListener(listener: (AppUpdateSnapshot) -> Unit) {
        listeners.add(listener)
        mainHandler.post { if (listener in listeners) listener(snapshot) }
    }

    fun removeListener(listener: (AppUpdateSnapshot) -> Unit) {
        listeners.remove(listener)
    }

    /**
     * Attaches an update-capable foreground Activity (HostListActivity or SettingsActivity).
     * SessionWebViewActivity does not attach so downloads completing while chatting post a gentle
     * notification instead of interrupting typing.
     */
    fun attachForegroundUi(activity: Activity, onRequestOpenSheet: () -> Unit) {
        synchronized(lock) {
            foregroundUiActivity = WeakReference(activity)
            sheetExpandHandler = onRequestOpenSheet
        }
        if (showInstallFailure) {
            showInstallFailure = false
            if (snapshot.phase is AppUpdatePhase.InstallFailed) requestForegroundSheetOpen()
        }
    }

    fun detachForegroundUi(activity: Activity) {
        synchronized(lock) {
            if (foregroundUiActivity?.get() === activity) {
                foregroundUiActivity = null
                sheetExpandHandler = null
            }
        }
    }

    private fun foregroundActivityOrNull(): Activity? {
        val activity = synchronized(lock) { foregroundUiActivity?.get() } ?: return null
        return if (!activity.isFinishing && !activity.isDestroyed) activity else null
    }

    fun checkForUpdates(
        context: Context,
        manual: Boolean,
        preferredOrigin: String?,
        force: Boolean = manual,
        onManualOutcome: ((ManualCheckOutcome) -> Unit)? = null,
    ) {
        val appContext = context.applicationContext ?: context
        synchronized(lock) {
            if (checkRunning) return
            checkRunning = true
        }
        if (manual) {
            updateSnapshot { it.copy(checking = true) }
        }
        Thread({
            val result = try {
                UpdateChecker(appContext).checkBlocking(
                    force = force,
                    hostFallback = { HostUpdateRelay.fetchManifestFromPairedHosts(appContext, preferredOrigin) },
                )
            } catch (_: Throwable) {
                UpdateCheckResult.Error(UpdateCheckError.NETWORK)
            }
            val store = AppUpdateStore(appContext)
            val installer = ApkUpdateInstaller(appContext)

            synchronized(lock) { checkRunning = false }

            when (result) {
                is UpdateCheckResult.Available -> {
                    val manifest = result.manifest
                    store.saveCachedManifest(manifest)
                    val readyFile = installer.findVerifiedReadyApk(manifest)
                    val partialBytes = if (readyFile == null) installer.partialDownloadBytes(manifest) else 0L
                    val skippedForAuto = !manual && store.isSkippedForAutoCheck(manifest.versionCode)
                    updateSnapshot { prev ->
                        val nextPhase = when {
                            prev.phase is AppUpdatePhase.Downloading || prev.phase is AppUpdatePhase.Verifying -> prev.phase
                            readyFile != null -> AppUpdatePhase.ReadyToInstall(manifest)
                            else -> AppUpdatePhase.Available(manifest, partialBytes = partialBytes)
                        }
                        prev.copy(
                            checking = false,
                            availableManifest = manifest,
                            phase = nextPhase,
                        )
                    }
                    if (manual) {
                        mainHandler.post { onManualOutcome?.invoke(ManualCheckOutcome.UpdateAvailable(manifest)) }
                    } else if (!skippedForAuto && readyFile == null && partialBytes == 0L) {
                        // Gentle badge-only auto check: no jarring popup modal on cold start.
                    }
                }
                is UpdateCheckResult.UpToDate -> {
                    val installedCode = runCatching { UpdateChecker.installedVersionCode(appContext) }.getOrNull()
                    if (installedCode != null && result.latestVersionCode <= installedCode) {
                        store.clearCachedManifest()
                        ApkUpdateInstaller.cleanupAllStaleUpdates(appContext)
                    }
                    updateSnapshot { prev ->
                        prev.copy(
                            checking = false,
                            availableManifest = null,
                            phase = if (prev.phase is AppUpdatePhase.Downloading) prev.phase else AppUpdatePhase.Idle,
                        )
                    }
                    if (manual) mainHandler.post { onManualOutcome?.invoke(ManualCheckOutcome.UpToDate) }
                }
                UpdateCheckResult.NoPublishedRelease -> {
                    updateSnapshot { it.copy(checking = false) }
                    if (manual) mainHandler.post { onManualOutcome?.invoke(ManualCheckOutcome.NoRelease) }
                }
                is UpdateCheckResult.Error -> {
                    updateSnapshot { it.copy(checking = false) }
                    if (manual) mainHandler.post { onManualOutcome?.invoke(ManualCheckOutcome.Failed(result.code)) }
                }
                is UpdateCheckResult.Throttled -> {
                    updateSnapshot { it.copy(checking = false) }
                }
            }
        }, "dsh-update-check").apply { isDaemon = true }.start()
    }

    fun skipVersion(context: Context, versionCode: Int) {
        AppUpdateStore(context).setSkippedVersionCode(versionCode)
    }

    /**
     * Installs immediately when the verified APK is already on disk, or starts a background-capable
     * resumable download via [ApkUpdateDownloadService] (falling back to in-process if restricted).
     */
    fun startOrInstall(
        activity: Activity,
        manifest: UpdateManifest,
        preferredOrigin: String?,
        method: InstallMethod = ApkInstallPolicy.preferredMethod(),
    ) {
        val appContext = activity.applicationContext ?: activity
        if (BuildConfig.DEBUG) {
            updateSnapshot {
                it.copy(
                    availableManifest = manifest,
                    phase = AppUpdatePhase.InstallFailed(
                        manifest = manifest,
                        message = appContext.getString(R.string.update_debug_build_unavailable),
                        retryMethod = null,
                        showBrowserFallback = true,
                    ),
                )
            }
            return
        }

        val installer = ApkUpdateInstaller(appContext)
        if (!installer.canRequestPackageInstalls()) {
            Toast.makeText(activity, activity.getString(R.string.update_install_permission_toast), Toast.LENGTH_LONG).show()
            try {
                activity.startActivity(installer.createInstallPermissionIntent())
            } catch (_: Exception) {
                Toast.makeText(activity, activity.getString(R.string.update_install_settings_unavailable), Toast.LENGTH_SHORT).show()
            }
            return
        }

        AppUpdateStore(appContext).saveCachedManifest(manifest)
        ApkUpdateDownloadService.cancelReadyNotification(appContext)

        // The worker verifies any cached APK. Hashing the file here would block the UI.
        val partialBytes = installer.partialDownloadBytes(manifest)
        val initialPercent = ((partialBytes * 100L) / manifest.size).toInt().coerceIn(0, 99)
        val download = synchronized(lock) {
            if (activeDownload != null) {
                updateSnapshot { prev ->
                    val current = prev.phase
                    if (current is AppUpdatePhase.Downloading) prev.copy(phase = current.copy(inBackground = false)) else prev
                }
                return
            }
            UpdateTransfer(manifest, preferredOrigin, method).also { activeDownload = it }
        }
        updateSnapshot {
            it.copy(
                availableManifest = manifest,
                phase = AppUpdatePhase.Downloading(
                    manifest = manifest,
                    downloadedBytes = partialBytes,
                    totalBytes = manifest.size,
                    percent = initialPercent,
                    inBackground = false,
                ),
            )
        }

        // Start foreground download service for notification progress & background survival;
        // if the OS restricts FGS start, gracefully fall back to in-process background thread.
        val startedService = ApkUpdateDownloadService.startDownload(appContext, download.id)
        if (!startedService) {
            Thread({
                runActiveDownload(appContext, download.id, onProgressNotification = null, onFinished = null)
            }, "dsh-update-download-fallback").start()
        }
    }

    fun moveDownloadToBackground() {
        updateSnapshot { prev ->
            val current = prev.phase
            if (current is AppUpdatePhase.Downloading) {
                prev.copy(phase = current.copy(inBackground = true))
            } else {
                prev
            }
        }
    }

    fun cancelDownload(context: Context) {
        val appContext = context.applicationContext ?: context
        val job = synchronized(lock) {
            val current = activeDownload ?: return
            if (snapshot.phase !is AppUpdatePhase.Downloading) return
            current.cancel()
            activeDownload = null
            current
        }
        ApkUpdateDownloadService.stopAndClear(appContext)
        ApkUpdateInstaller(appContext).deletePartialFor(job.manifest)
        updateSnapshot { it.copy(availableManifest = job.manifest, phase = AppUpdatePhase.Available(job.manifest, cancelled = true)) }
    }

    /** A late service start or callback must not acquire or overwrite the next download. */
    internal fun runActiveDownload(
        appContext: Context,
        id: Long,
        onProgressNotification: ((AppUpdatePhase) -> Unit)?,
        onFinished: ((readyManifest: UpdateManifest?, postReadyNotification: Boolean) -> Unit)?,
    ) {
        val job = synchronized(lock) {
            val current = activeDownload?.takeIf { it.id == id && !it.started } ?: return
            current.started = true
            current
        }
        val manifest = job.manifest
        val installer = ApkUpdateInstaller(appContext)
        fun progress(next: (AppUpdatePhase.Downloading) -> AppUpdatePhase) {
            mainHandler.post {
                if (!isActive(id)) return@post
                val current = snapshot.phase as? AppUpdatePhase.Downloading ?: return@post
                val phase = next(current)
                if (phase == current) return@post
                updateSnapshot { it.copy(phase = phase) }
                onProgressNotification?.invoke(phase)
            }
        }
        val prepared = try {
            installer.prepareAndVerifyApk(
                transfer = job,
                lanDownloadProvider = {
                    try {
                        HostUpdateRelay.prepareLanApkDownload(appContext, job) {
                            progress { it.copy(preparingOnHost = true) }
                        }
                    } finally {
                        progress { it.copy(preparingOnHost = false) }
                    }
                },
                onProgressBytes = { downloaded, total, percent ->
                    progress { it.copy(downloadedBytes = downloaded, totalBytes = total, percent = percent) }
                },
                onVerifying = { progress { AppUpdatePhase.Verifying(manifest) } },
            )
        } catch (_: Throwable) {
            PreparedApkResult.Failed(InstallError.STORAGE)
        }
        mainHandler.post {
            synchronized(lock) {
                if (activeDownload !== job) return@post
                activeDownload = null
            }
            when (prepared) {
                is PreparedApkResult.Ready -> {
                    updateSnapshot { it.copy(phase = AppUpdatePhase.ReadyToInstall(manifest)) }
                    val foreground = foregroundActivityOrNull() != null
                    onFinished?.invoke(manifest, !foreground)
                    if (foreground) launchReadyApkAsync(appContext, manifest, prepared.apkFile, job.method)
                }
                PreparedApkResult.Cancelled -> {
                    updateSnapshot { it.copy(phase = AppUpdatePhase.Available(manifest, cancelled = true)) }
                    onFinished?.invoke(null, false)
                }
                is PreparedApkResult.Failed -> {
                    updateSnapshot {
                        it.copy(phase = AppUpdatePhase.InstallFailed(
                            manifest, AppUpdateHelper.installErrorMessage(appContext, prepared.code),
                        ))
                    }
                    onFinished?.invoke(null, false)
                    requestForegroundSheetOpen()
                }
            }
        }
    }

    private fun launchReadyApkAsync(
        appContext: Context,
        manifest: UpdateManifest,
        apkFile: java.io.File,
        method: InstallMethod,
    ) {
        updateSnapshot {
            it.copy(
                availableManifest = manifest,
                phase = AppUpdatePhase.Verifying(manifest),
            )
        }
        Thread({
            val result = try {
                ApkUpdateInstaller(appContext).launchVerifiedApk(manifest, apkFile, method)
            } catch (_: Throwable) {
                InstallResult.Failed(InstallError.INSTALLER_UNAVAILABLE)
            }
            mainHandler.post {
                val activity = foregroundActivityOrNull()
                when (result) {
                    is InstallResult.SessionCommitted -> {
                        // A fast installer may already have delivered the final result.
                        if (synchronized(lock) { installSession?.id } != result.sessionId) return@post
                        updateSnapshot {
                            it.copy(
                                availableManifest = manifest,
                                phase = AppUpdatePhase.ReadyToInstall(manifest),
                            )
                        }
                        if (activity != null) {
                            Toast.makeText(
                                activity,
                                activity.getString(R.string.update_install_started_toast),
                                Toast.LENGTH_SHORT,
                            ).show()
                        }
                    }
                    is InstallResult.LaunchIntentReady -> {
                        val launched = if (activity != null) {
                            AppUpdateHelper.launchApkInstallerFromActivity(activity, result.launchIntent)
                        } else {
                            try {
                                result.launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                appContext.startActivity(result.launchIntent)
                                true
                            } catch (_: Throwable) {
                                false
                            }
                        }
                        if (launched) {
                            updateSnapshot {
                                it.copy(
                                    availableManifest = manifest,
                                    phase = AppUpdatePhase.ReadyToInstall(manifest),
                                )
                            }
                            if (activity != null) {
                                Toast.makeText(
                                    activity,
                                    activity.getString(R.string.update_install_started_toast),
                                    Toast.LENGTH_SHORT,
                                ).show()
                            }
                        } else {
                            updateSnapshot {
                                it.copy(
                                    availableManifest = manifest,
                                    phase = AppUpdatePhase.InstallFailed(
                                        manifest = manifest,
                                        message = AppUpdateHelper.installErrorMessage(
                                            appContext,
                                            InstallError.INSTALLER_UNAVAILABLE,
                                        ),
                                        retryMethod = ApkInstallPolicy.alternateMethod(method),
                                        showBrowserFallback = true,
                                    ),
                                )
                            }
                            requestForegroundSheetOpen()
                        }
                    }
                    is InstallResult.NeedsInstallPermission -> {
                        updateSnapshot {
                            it.copy(
                                availableManifest = manifest,
                                phase = AppUpdatePhase.ReadyToInstall(manifest),
                            )
                        }
                        if (activity != null) {
                            Toast.makeText(
                                activity,
                                activity.getString(R.string.update_install_permission_toast),
                                Toast.LENGTH_LONG,
                            ).show()
                            try {
                                activity.startActivity(result.permissionIntent)
                            } catch (_: Exception) {
                                Toast.makeText(
                                    activity,
                                    activity.getString(R.string.update_install_settings_unavailable),
                                    Toast.LENGTH_SHORT,
                                ).show()
                            }
                        }
                    }
                    is InstallResult.Failed -> {
                        updateSnapshot {
                            it.copy(
                                availableManifest = manifest,
                                phase = AppUpdatePhase.InstallFailed(
                                    manifest = manifest,
                                    message = AppUpdateHelper.installErrorMessage(appContext, result.code),
                                    retryMethod = null,
                                    showBrowserFallback = true,
                                ),
                            )
                        }
                        requestForegroundSheetOpen()
                    }
                }
            }
        }, "dsh-update-launch").start()
    }

    internal fun registerInstallSession(id: Int, manifest: UpdateManifest) {
        synchronized(lock) { installSession = InstallSession(id, manifest) }
    }

    internal fun forgetInstallSession(id: Int) {
        synchronized(lock) { if (installSession?.id == id) installSession = null }
    }

    /** Called on the main thread by the explicit PackageInstaller result receiver. */
    internal fun installResult(appContext: Context, id: Int, status: Int, confirm: Intent?) {
        val session = synchronized(lock) {
            val active = installSession
            if (active != null && active.id != id) return
            active
        }
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION && confirm != null) {
            val activity = foregroundActivityOrNull()
            if (activity != null && runCatching { activity.startActivity(confirm) }.isSuccess) return
            if (runCatching { appContext.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }.isSuccess) return
        }
        forgetInstallSession(id)
        if (status == PackageInstaller.STATUS_SUCCESS) {
            ApkUpdateInstaller.cleanupAllStaleUpdates(appContext)
            AppUpdateStore(appContext).clearCachedManifest()
            ApkUpdateDownloadService.cancelReadyNotification(appContext)
            updateSnapshot { AppUpdateSnapshot() }
            return
        }
        val current = snapshot
        val manifest = session?.manifest ?: current.activeManifest ?: return
        if (current.activeManifest != manifest || current.phase is AppUpdatePhase.Downloading) return
        if (status == PackageInstaller.STATUS_FAILURE_ABORTED) {
            // Recheck the cache off the receiver thread without overwriting a newer attempt.
            Thread({
                val ready = ApkUpdateInstaller(appContext).findVerifiedReadyApk(manifest) != null
                updateSnapshot {
                    if (it.phase !== current.phase) return@updateSnapshot it
                    it.copy(phase = if (ready) AppUpdatePhase.ReadyToInstall(manifest) else AppUpdatePhase.Idle)
                }
            }, "dsh-update-recheck").start()
            return
        }
        val reason = ApkInstallPolicy.classifySessionFailure(status)
        updateSnapshot {
            it.copy(
                availableManifest = manifest,
                phase = AppUpdatePhase.InstallFailed(
                    manifest = manifest,
                    message = AppUpdateHelper.sessionFailureMessage(appContext, reason),
                    retryMethod = ApkInstallPolicy.alternateMethod(InstallMethod.SESSION),
                    showBrowserFallback = true,
                ),
            )
        }
        if (foregroundActivityOrNull() == null) showInstallFailure = true else requestForegroundSheetOpen()
    }

    private fun requestForegroundSheetOpen() {
        val expand = synchronized(lock) { sheetExpandHandler }
        if (expand != null) {
            mainHandler.post { expand() }
        }
    }

    private fun updateSnapshot(transform: (AppUpdateSnapshot) -> AppUpdateSnapshot) {
        val next = synchronized(lock) {
            val updated = transform(snapshot)
            snapshot = updated
            updated
        }
        mainHandler.post {
            if (snapshot !== next) return@post
            for (listener in listeners) {
                listener(next)
            }
        }
    }
}
