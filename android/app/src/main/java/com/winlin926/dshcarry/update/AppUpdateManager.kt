package com.winlin926.dshcarry.update

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.widget.Toast
import com.winlin926.dshcarry.BuildConfig
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.ui.AppUpdateHelper
import java.lang.ref.WeakReference
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.atomic.AtomicBoolean

/** Process-wide update phase shared across HostListActivity, SettingsActivity, and the download service. */
sealed interface AppUpdatePhase {
    data object Idle : AppUpdatePhase

    data class Available(
        val manifest: UpdateManifest,
        val partialBytes: Long = 0L,
    ) : AppUpdatePhase

    data class Downloading(
        val manifest: UpdateManifest,
        val downloadedBytes: Long,
        val totalBytes: Long,
        val percent: Int,
        val inBackground: Boolean = false,
    ) : AppUpdatePhase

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
    private var downloadRunning = false
    private var activeCancelSignal: AtomicBoolean? = null
    private var activeDownloadManifest: UpdateManifest? = null
    private var activeDownloadOrigin: String? = null
    private var activeDownloadMethod: InstallMethod = ApkInstallPolicy.preferredMethod()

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
                it.copy(
                    availableManifest = cached,
                    phase = AppUpdatePhase.Available(cached, partialBytes = partial),
                )
            }
        }
    }

    fun addListener(listener: (AppUpdateSnapshot) -> Unit) {
        listeners.add(listener)
        val current = snapshot
        mainHandler.post { listener(current) }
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
        ApkInstallSessionBus.attachForeground(activity) { event ->
            handleInstallSessionEvent(activity, event)
        }
    }

    fun detachForegroundUi(activity: Activity) {
        synchronized(lock) {
            if (foregroundUiActivity?.get() === activity) {
                foregroundUiActivity = null
                sheetExpandHandler = null
            }
        }
        ApkInstallSessionBus.detachForeground(activity)
    }

    private fun foregroundActivityOrNull(): Activity? {
        val activity = synchronized(lock) { foregroundUiActivity?.get() } ?: return null
        return if (!activity.isFinishing && !activity.isDestroyed) activity else null
    }

    fun checkForUpdates(
        context: Context,
        manual: Boolean,
        preferredOrigin: String?,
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
                    force = manual,
                    hostFallback = { AppUpdateHelper.fetchManifestFromPairedHosts(appContext, preferredOrigin) },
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

        // Fast path: verified APK already downloaded on disk (including after swipe-away restart or retry).
        val existingReady = installer.findVerifiedReadyApk(manifest)
        if (existingReady != null) {
            launchReadyApkAsync(appContext, manifest, existingReady, method)
            return
        }

        val partialBytes = installer.partialDownloadBytes(manifest)
        val initialPercent = if (manifest.size > 0L) ((partialBytes * 100L) / manifest.size).toInt().coerceIn(0, 99) else 0
        synchronized(lock) {
            if (downloadRunning) {
                // Already downloading this update: bring the sheet back into foreground view.
                activeDownloadMethod = method
                updateSnapshot { prev ->
                    val current = prev.phase
                    if (current is AppUpdatePhase.Downloading) {
                        prev.copy(phase = current.copy(inBackground = false))
                    } else {
                        prev
                    }
                }
                return
            }
            downloadRunning = true
            activeCancelSignal = AtomicBoolean(false)
            activeDownloadManifest = manifest
            activeDownloadOrigin = preferredOrigin
            activeDownloadMethod = method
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
        val startedService = ApkUpdateDownloadService.startDownload(appContext, manifest.versionName, initialPercent)
        if (!startedService) {
            Thread({
                runActiveDownload(appContext, onProgressNotification = null, onFinished = null)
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
        val manifestToClean: UpdateManifest?
        synchronized(lock) {
            activeCancelSignal?.set(true)
            manifestToClean = activeDownloadManifest ?: snapshot.activeManifest
        }
        ApkUpdateDownloadService.stopAndClear(appContext)
        if (manifestToClean != null) {
            ApkUpdateInstaller(appContext).deletePartialFor(manifestToClean)
            updateSnapshot {
                it.copy(
                    availableManifest = manifestToClean,
                    phase = AppUpdatePhase.Available(manifestToClean, partialBytes = 0L),
                )
            }
        } else {
            updateSnapshot { it.copy(phase = AppUpdatePhase.Idle) }
        }
    }

    /** Called by [ApkUpdateDownloadService] (or fallback thread) on a worker thread. */
    internal fun runActiveDownload(
        appContext: Context,
        onProgressNotification: ((versionName: String, downloadedBytes: Long, totalBytes: Long, percent: Int, verifying: Boolean) -> Unit)?,
        onFinished: ((readyManifest: UpdateManifest?, postReadyNotification: Boolean) -> Unit)?,
    ) {
        val manifest: UpdateManifest
        val origin: String?
        val cancelSignal: AtomicBoolean
        val method: InstallMethod
        synchronized(lock) {
            manifest = activeDownloadManifest ?: run {
                downloadRunning = false
                onFinished?.invoke(null, false)
                return
            }
            origin = activeDownloadOrigin
            cancelSignal = activeCancelSignal ?: AtomicBoolean(false)
            method = activeDownloadMethod
        }

        val installer = ApkUpdateInstaller(appContext)
        val prepared = try {
            installer.prepareAndVerifyApk(
                manifest = manifest,
                lanDownloadProvider = { AppUpdateHelper.prepareLanApkDownload(appContext, origin, manifest) },
                cancelSignal = cancelSignal,
                onProgressBytes = { downloaded, total, percent ->
                    updateSnapshot { prev ->
                        val inBg = (prev.phase as? AppUpdatePhase.Downloading)?.inBackground ?: false
                        prev.copy(
                            availableManifest = manifest,
                            phase = AppUpdatePhase.Downloading(
                                manifest = manifest,
                                downloadedBytes = downloaded,
                                totalBytes = total,
                                percent = percent,
                                inBackground = inBg,
                            ),
                        )
                    }
                    onProgressNotification?.invoke(manifest.versionName, downloaded, total, percent, false)
                },
                onVerifying = {
                    updateSnapshot { prev ->
                        prev.copy(
                            availableManifest = manifest,
                            phase = AppUpdatePhase.Verifying(manifest),
                        )
                    }
                    onProgressNotification?.invoke(manifest.versionName, manifest.size, manifest.size, 100, true)
                },
            )
        } catch (_: Throwable) {
            PreparedApkResult.Failed(InstallError.STORAGE)
        }

        synchronized(lock) {
            downloadRunning = false
            activeCancelSignal = null
            activeDownloadManifest = null
        }

        when (prepared) {
            is PreparedApkResult.Ready -> {
                updateSnapshot {
                    it.copy(
                        availableManifest = manifest,
                        phase = AppUpdatePhase.ReadyToInstall(manifest),
                    )
                }
                val fgActivity = foregroundActivityOrNull()
                if (fgActivity != null) {
                    // User is looking at HostList or Settings: seamlessly launch the installer now.
                    onFinished?.invoke(manifest, false)
                    launchReadyApkAsync(appContext, manifest, prepared.apkFile, method)
                } else {
                    // User is chatting in SessionWebViewActivity or backgrounded the app:
                    // notify gently without interrupting typing.
                    onFinished?.invoke(manifest, true)
                }
            }
            PreparedApkResult.Cancelled -> {
                installer.deletePartialFor(manifest)
                updateSnapshot {
                    it.copy(
                        availableManifest = manifest,
                        phase = AppUpdatePhase.Available(manifest, partialBytes = 0L),
                    )
                }
                onFinished?.invoke(null, false)
            }
            is PreparedApkResult.Failed -> {
                val partial = installer.partialDownloadBytes(manifest)
                updateSnapshot {
                    it.copy(
                        availableManifest = manifest,
                        phase = AppUpdatePhase.InstallFailed(
                            manifest = manifest,
                            message = AppUpdateHelper.installErrorMessage(appContext, prepared.code),
                            retryMethod = null,
                            showBrowserFallback = true,
                        ),
                    )
                }
                // Keep partial bytes on disk so retry resumes automatically; surface the sheet if visible.
                if (partial > 0L) {
                    AppUpdateStore(appContext).saveCachedManifest(manifest)
                }
                onFinished?.invoke(null, false)
                requestForegroundSheetOpen()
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

    private fun handleInstallSessionEvent(activity: Activity, event: ApkInstallEvent) {
        if (activity.isDestroyed || activity.isFinishing) return
        val appContext = activity.applicationContext ?: activity
        when (event) {
            is ApkInstallEvent.PendingUserAction -> Unit
            is ApkInstallEvent.Succeeded -> {
                AppUpdateStore(appContext).clearCachedManifest()
                ApkUpdateDownloadService.cancelReadyNotification(appContext)
                updateSnapshot { AppUpdateSnapshot() }
            }
            is ApkInstallEvent.Aborted -> {
                val manifest = snapshot.activeManifest
                if (manifest != null && ApkUpdateInstaller(appContext).findVerifiedReadyApk(manifest) != null) {
                    updateSnapshot {
                        it.copy(
                            availableManifest = manifest,
                            phase = AppUpdatePhase.ReadyToInstall(manifest),
                        )
                    }
                } else {
                    updateSnapshot { it.copy(phase = AppUpdatePhase.Idle) }
                }
            }
            is ApkInstallEvent.Failed -> {
                val manifest = event.manifest ?: snapshot.activeManifest ?: return
                updateSnapshot {
                    it.copy(
                        availableManifest = manifest,
                        phase = AppUpdatePhase.InstallFailed(
                            manifest = manifest,
                            message = AppUpdateHelper.sessionFailureMessage(appContext, event.reason),
                            retryMethod = ApkInstallPolicy.alternateMethod(event.method),
                            showBrowserFallback = true,
                        ),
                    )
                }
                requestForegroundSheetOpen()
            }
        }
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
            for (listener in listeners) {
                listener(next)
            }
        }
    }
}
