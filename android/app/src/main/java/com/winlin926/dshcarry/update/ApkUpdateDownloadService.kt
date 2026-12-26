package com.winlin926.dshcarry.update

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.SystemClock
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.notify.NotificationMonitorService
import com.winlin926.dshcarry.ui.HostListActivity
import java.net.HttpURLConnection
import java.util.Locale
import java.util.concurrent.atomic.AtomicLong

/** One attempt owns its HTTP connection, callbacks and access to the resumable file. */
internal class UpdateTransfer(
    val manifest: UpdateManifest,
    val origin: String?,
    val method: InstallMethod,
) {
    var started = false
    val id = sequence.incrementAndGet()
    @Volatile var cancelled = false
        private set
    private var connection: HttpURLConnection? = null

    @Synchronized fun attach(opened: HttpURLConnection): Boolean {
        if (cancelled) return false
        connection = opened
        return true
    }

    @Synchronized fun detach(opened: HttpURLConnection) {
        if (connection === opened) connection = null
    }

    @Synchronized fun cancel() {
        cancelled = true
        val opened = connection ?: return
        connection = null
        // Android's disconnect can wait for a socket lock. Never do that on the UI thread.
        Thread({ runCatching { opened.disconnect() } }, "dsh-update-cancel").start()
    }

    companion object {
        private val sequence = AtomicLong(System.currentTimeMillis())
    }
}

/**
 * Foreground dataSync service that hosts background update APK downloads, displays a quiet
 * progress notification with a Cancel action, and posts a tap-to-install notification once
 * verified if the user is chatting or outside the app.
 *
 * If an OEM force-kills the process on swipe-away, the .part file stays on disk in filesDir/updates
 * so the next launch resumes seamlessly via HTTP Range.
 */
class ApkUpdateDownloadService : Service() {
    private var notificationManager: NotificationManager? = null
    private var lastNotifyMs = 0L

    override fun onCreate() {
        super.onCreate()
        notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        ensureChannels(this)
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val id = intent?.getLongExtra(EXTRA_TRANSFER_ID, -1L) ?: -1L
        if (!AppUpdateManager.isActive(id)) {
            if (AppUpdateManager.currentSnapshot().phase !is AppUpdatePhase.Downloading) stopSelf(startId)
            return START_NOT_STICKY
        }
        when (intent?.action) {
            ACTION_CANCEL -> {
                AppUpdateManager.cancelDownload(applicationContext)
                stopForegroundCompat()
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_START -> {
                val current = AppUpdateManager.currentSnapshot().phase
                val startedFg = enterForeground(buildProgressNotification(id, current))
                if (!startedFg) stopSelf(startId)
                Thread({
                    AppUpdateManager.runActiveDownload(
                        appContext = applicationContext,
                        id = id,
                        onProgressNotification = { phase ->
                            val now = SystemClock.elapsedRealtime()
                            val waiting = (phase as? AppUpdatePhase.Downloading)?.waitingLabel
                            if (startedFg && (waiting != null || phase is AppUpdatePhase.Verifying || now - lastNotifyMs >= NOTIFY_THROTTLE_MS)) {
                                lastNotifyMs = now
                                runCatching { notificationManager?.notify(NOTIFICATION_ID_PROGRESS, buildProgressNotification(id, phase)) }
                            }
                        },
                        onFinished = { readyManifest, postReady ->
                            if (startedFg) stopForegroundCompat()
                            if (readyManifest != null && postReady) postReadyNotification(applicationContext, readyManifest.versionName)
                            stopSelf(startId)
                        },
                    )
                }, "dsh-update-download").start()
                return START_NOT_STICKY
            }
            else -> {
                stopForegroundCompat()
                stopSelf()
                return START_NOT_STICKY
            }
        }
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        // Keep partial file on disk; if the ROM kills this process, cold start resumes via HTTP Range.
        super.onTaskRemoved(rootIntent)
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        // Android 15+ dataSync FGS timeout guard: stop cleanly while preserving .part for resume.
        stopForegroundCompat()
        stopSelf(startId)
    }

    private fun enterForeground(notification: Notification): Boolean = try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID_PROGRESS,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC,
            )
        } else {
            startForeground(NOTIFICATION_ID_PROGRESS, notification)
        }
        true
    } catch (_: Throwable) {
        false
    }

    private fun stopForegroundCompat() {
        try {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } catch (_: Throwable) {
            // Ignore when not in foreground.
        }
        runCatching { notificationManager?.cancel(NOTIFICATION_ID_PROGRESS) }
    }

    private fun buildProgressNotification(id: Long, phase: AppUpdatePhase): Notification {
        val download = phase as? AppUpdatePhase.Downloading
        val percent = download?.percent ?: 0
        val waiting = download?.waitingLabel
        val title = when {
            download == null -> getString(R.string.update_install_verifying_title)
            waiting != null -> getString(R.string.update_available_title)
            else -> getString(R.string.update_notify_downloading_title, download.manifest.versionName)
        }
        val contentText = when {
            download == null -> getString(R.string.update_notify_verifying_text)
            waiting != null -> getString(waiting)
            else -> getString(
                R.string.update_notify_downloading_detail,
                formatCompactSize(download.downloadedBytes),
                formatCompactSize(download.totalBytes),
                percent,
            )
        }

        val openIntent = Intent(this, HostListActivity::class.java).apply {
            action = HostListActivity.ACTION_OPEN_UPDATE_SHEET
            putExtra(HostListActivity.EXTRA_SKIP_AUTO_CONNECT, true)
            putExtra(HostListActivity.EXTRA_OPEN_UPDATE_SHEET, true)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        }
        val openPending = PendingIntent.getActivity(
            this,
            REQ_OPEN_PROGRESS,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val cancelIntent = Intent(this, ApkUpdateDownloadService::class.java).apply {
            action = ACTION_CANCEL
            putExtra(EXTRA_TRANSFER_ID, id)
        }
        val cancelPending = PendingIntent.getService(
            this,
            REQ_CANCEL + id.toInt(),
            cancelIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val builder = Notification.Builder(this, CHANNEL_PROGRESS)
            .setSmallIcon(R.drawable.ic_stat_dsh)
            .setContentTitle(title)
            .setContentText(contentText)
            .setContentIntent(openPending)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setProgress(100, percent.coerceIn(0, 100), download == null || waiting != null)
            .setCategory(Notification.CATEGORY_PROGRESS)
        if (download != null) {
            builder.addAction(
                Notification.Action.Builder(
                    null,
                    getString(R.string.action_cancel),
                    cancelPending,
                ).build(),
            )
        }
        return builder.build()
    }

    companion object {
        const val CHANNEL_PROGRESS = "dsh_carry_update_progress"
        const val CHANNEL_READY = "dsh_carry_update_ready"
        private const val NOTIFICATION_ID_PROGRESS = 2201
        private const val NOTIFICATION_ID_READY = 2202
        private const val REQ_OPEN_PROGRESS = 2211
        private const val REQ_CANCEL = 2212
        private const val REQ_INSTALL_READY = 2213
        private const val NOTIFY_THROTTLE_MS = 450L

        private const val ACTION_START = "com.winlin926.dshcarry.action.START_UPDATE_DOWNLOAD"
        private const val ACTION_CANCEL = "com.winlin926.dshcarry.action.CANCEL_UPDATE_DOWNLOAD"
        private const val EXTRA_TRANSFER_ID = "transfer_id"

        fun startDownload(context: Context, id: Long): Boolean {
            val appContext = context.applicationContext ?: context
            if (!NotificationMonitorService.hasNotificationPermission(appContext)) {
                return false
            }
            val intent = Intent(appContext, ApkUpdateDownloadService::class.java).apply {
                action = ACTION_START
                putExtra(EXTRA_TRANSFER_ID, id)
            }
            return try {
                appContext.startForegroundService(intent)
                true
            } catch (_: Throwable) {
                false
            }
        }

        fun stopAndClear(context: Context) {
            val appContext = context.applicationContext ?: context
            runCatching { appContext.stopService(Intent(appContext, ApkUpdateDownloadService::class.java)) }
            val nm = appContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            runCatching { nm?.cancel(NOTIFICATION_ID_PROGRESS) }
        }

        fun cancelReadyNotification(context: Context) {
            val appContext = context.applicationContext ?: context
            val nm = appContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            runCatching { nm?.cancel(NOTIFICATION_ID_READY) }
        }

        fun postReadyNotification(context: Context, versionName: String) {
            val appContext = context.applicationContext ?: context
            if (!NotificationMonitorService.hasNotificationPermission(appContext)) return
            ensureChannels(appContext)
            val nm = appContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            val installIntent = Intent(appContext, HostListActivity::class.java).apply {
                action = HostListActivity.ACTION_INSTALL_READY_UPDATE
                putExtra(HostListActivity.EXTRA_SKIP_AUTO_CONNECT, true)
                putExtra(HostListActivity.EXTRA_INSTALL_READY_UPDATE, true)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            }
            val pending = PendingIntent.getActivity(
                appContext,
                REQ_INSTALL_READY,
                installIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            val notification = Notification.Builder(appContext, CHANNEL_READY)
                .setSmallIcon(R.drawable.ic_stat_dsh)
                .setContentTitle(appContext.getString(R.string.update_notify_ready_title, versionName))
                .setContentText(appContext.getString(R.string.update_notify_ready_text))
                .setContentIntent(pending)
                .setAutoCancel(true)
                .setCategory(Notification.CATEGORY_STATUS)
                .build()
            runCatching { nm.notify(NOTIFICATION_ID_READY, notification) }
        }

        fun ensureChannels(context: Context) {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            val progressChannel = NotificationChannel(
                CHANNEL_PROGRESS,
                context.getString(R.string.update_notify_channel_progress_name),
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                setShowBadge(false)
                enableVibration(false)
                setSound(null, null)
            }
            val readyChannel = NotificationChannel(
                CHANNEL_READY,
                context.getString(R.string.update_notify_channel_ready_name),
                NotificationManager.IMPORTANCE_DEFAULT,
            )
            runCatching {
                nm.createNotificationChannel(progressChannel)
                nm.createNotificationChannel(readyChannel)
            }
        }

        private fun formatCompactSize(bytes: Long): String {
            val mb = bytes / (1024.0 * 1024.0)
            return String.format(Locale.US, "%.1f MB", mb)
        }
    }
}
