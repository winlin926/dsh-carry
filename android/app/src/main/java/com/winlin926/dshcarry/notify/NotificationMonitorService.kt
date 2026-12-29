package com.winlin926.dshcarry.notify

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.net.ConnectivityManager
import android.net.Network
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.data.HostStore
import com.winlin926.dshcarry.engine.GeckoRuntimeHolder
import com.winlin926.dshcarry.ui.SessionWebViewActivity
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Zero-GMS background attention monitor for the single paired host persisted in [NotificationPrefs].
 *
 * Every poll POSTs `pushHeartbeat` to the host's manage endpoint with the WebView cookie for that
 * exact origin, feeds the returned snapshot into [AttentionTracker], and only posts approval/task
 * notifications while the app is in the background. No push SDK, no custom TLS trust, no logging
 * of cookies/URLs/bodies. Only an explicit revocation stops monitoring. Transient failures,
 * including ordinary proxy denials, retry with 6s -> 12s -> 24s -> 30s backoff.
 */
class NotificationMonitorService : Service() {
    private val mainHandler = Handler(Looper.getMainLooper())
    private var notificationManager: NotificationManager? = null
    private lateinit var prefs: NotificationPrefs
    private var executor: ExecutorService? = null

    @Volatile
    private var destroyed = false

    // Everything below is touched on the main thread only (plus mainHandler-posted callbacks).
    private var monitoring = false
    private var activeOrigin: String? = null
    private var tracker = AttentionTracker()
    private var generation = 0
    private var requestInFlight = false
    private var pollNowRequested = false
    private val pollPolicy = NotificationPollPolicy()
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var connectivityManager: ConnectivityManager? = null

    private val pollRunnable = Runnable { startRequest() }

    override fun onCreate() {
        super.onCreate()
        notificationManager = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        prefs = NotificationPrefs(this)
        executor = Executors.newSingleThreadExecutor { runnable ->
            Thread(runnable, "dsh-carry-notify").apply { isDaemon = true }
        }
        runningInstance = this
        createNotificationChannels()
        registerNetworkCallback()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            stopByUser()
            return START_NOT_STICKY
        }
        return startOrRefreshMonitoring()
    }

    /** Idempotent entry for ACTION_START (and for a null intent after a sticky restart). */
    private fun startOrRefreshMonitoring(): Int {
        if (!hasNotificationPermission(this)) {
            prefs.setEnabled(false)
            stopMonitoringAndSelf()
            return START_NOT_STICKY
        }
        val savedOrigin = prefs.getHostOrigin()
        if (!prefs.getEnabled() || savedOrigin == null) {
            if (prefs.getEnabled()) prefs.setEnabled(false)
            stopMonitoringAndSelf()
            return START_NOT_STICKY
        }
        val record = HostStore(applicationContext).findByOriginOrRoute(savedOrigin)
        if (record == null) {
            prefs.clear()
            stopMonitoringAndSelf(clearPausedNotice = true)
            return START_NOT_STICKY
        }
        val origin = if (record.allows(savedOrigin)) savedOrigin else {
            val replacement = record.allowedRoutes.firstOrNull()?.origin
            if (replacement != null && prefs.setTarget(replacement, record.name)) {
                replacement
            } else {
                prefs.setEnabled(false)
                stopMonitoringAndSelf(clearPausedNotice = true)
                return START_NOT_STICKY
            }
        }
        val name = prefs.getHostName()

        // Also refreshes the status notification (and satisfies a repeated startForegroundService).
        if (!enterForeground(buildStatusNotification(origin, name))) {
            prefs.setEnabled(false)
            stopMonitoringAndSelf()
            return START_NOT_STICKY
        }

        if (monitoring && activeOrigin == origin) {
            return START_STICKY
        }

        monitoring = true
        activeOrigin = origin
        generation++
        tracker = AttentionTracker()
        pollPolicy.reset()
        pollNowRequested = false
        // Drop notifications that belonged to a previous target/run; a stale in-flight result is ignored by generation.
        cancelNotification(NOTIFICATION_ID_APPROVAL)
        cancelNotification(NOTIFICATION_ID_TASK)
        cancelNotification(NOTIFICATION_ID_PAUSED)
        if (appVisible.get()) cancelNotification(NOTIFICATION_ID_APPROVAL)
        mainHandler.removeCallbacks(pollRunnable)
        if (requestInFlight) {
            pollNowRequested = true
        } else {
            schedulePoll(0L)
        }
        return START_STICKY
    }

    private fun enterForeground(notification: Notification): Boolean {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(
                    NOTIFICATION_ID_STATUS,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING,
                )
            } else {
                startForeground(NOTIFICATION_ID_STATUS, notification)
            }
            true
        } catch (_: SecurityException) {
            false
        } catch (_: IllegalStateException) {
            // Includes ForegroundServiceStartNotAllowedException (Android 12+) and missing FGS type (Android 14+).
            false
        } catch (_: RuntimeException) {
            false
        }
    }

    /** Defense-in-depth if the OS ever times out the foreground service: stop cleanly and notify the user. */
    override fun onTimeout(startId: Int, fgsType: Int) {
        val origin = activeOrigin ?: if (::prefs.isInitialized) prefs.getHostOrigin() else null
        if (::prefs.isInitialized) prefs.setEnabled(false)
        stopMonitoringAndSelf(clearPausedNotice = false)
        if (origin != null) postPausedNotification(origin, isTimeout = true)
        super.onTimeout(startId, fgsType)
    }

    private fun stopByUser() {
        prefs.setEnabled(false)
        stopMonitoringAndSelf(clearPausedNotice = true)
    }

    private fun handleRevoked() {
        val origin = activeOrigin
        if (origin != null && origin == prefs.getHostOrigin()) {
            HostStore(applicationContext).setRevoked(origin, true)
            prefs.clear()
        }
        stopMonitoringAndSelf(clearPausedNotice = true)
    }

    private fun handleSessionRequired() {
        // Process restarted cold without GeckoRuntime/session cookies: keep user intent enabled so
        // reopening SessionWebViewActivity resumes monitoring automatically, without booting Gecko in background.
        val origin = activeOrigin ?: prefs.getHostOrigin()
        stopMonitoringAndSelf(clearPausedNotice = false)
        if (origin != null) postPausedNotification(origin, isTimeout = false)
    }

    private fun stopMonitoringAndSelf(clearPausedNotice: Boolean = true) {
        monitoring = false
        generation++
        pollNowRequested = false
        mainHandler.removeCallbacks(pollRunnable)
        cancelAllNotifications(includePaused = clearPausedNotice)
        try {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } catch (_: RuntimeException) {
            // Never foreground / already stopped.
        }
        stopSelf()
    }

    private fun registerNetworkCallback() {
        if (networkCallback != null) return
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) {
                mainHandler.post {
                    if (destroyed || !monitoring) return@post
                    pollPolicy.onNetworkAvailable()
                    requestPollNow()
                }
            }
        }
        try {
            cm.registerDefaultNetworkCallback(callback)
            connectivityManager = cm
            networkCallback = callback
        } catch (_: RuntimeException) {
            // Missing ACCESS_NETWORK_STATE or a vendor limit: periodic polling still works.
        }
    }

    private fun unregisterNetworkCallback() {
        val callback = networkCallback ?: return
        networkCallback = null
        try {
            connectivityManager?.unregisterNetworkCallback(callback)
        } catch (_: RuntimeException) {
            // Already unregistered.
        }
        connectivityManager = null
    }

    private fun requestPollNow() {
        if (destroyed || !monitoring) return
        if (requestInFlight) {
            pollNowRequested = true
            return
        }
        schedulePoll(0L)
    }

    private fun schedulePoll(delayMs: Long) {
        if (destroyed || !monitoring) return
        mainHandler.removeCallbacks(pollRunnable)
        if (delayMs <= 0L) {
            mainHandler.post(pollRunnable)
        } else {
            mainHandler.postDelayed(pollRunnable, delayMs)
        }
    }

    private fun startRequest() {
        if (destroyed || !monitoring || requestInFlight) return
        val origin = activeOrigin ?: return
        val store = HostStore(applicationContext)
        val record = store.findByOriginOrRoute(origin)
        if (record == null || store.isRevoked(origin)) {
            prefs.clear()
            stopMonitoringAndSelf(clearPausedNotice = true)
            return
        }
        if (!record.allows(origin)) {
            val replacement = record.allowedRoutes.firstOrNull()?.origin
            if (replacement != null && prefs.setTarget(replacement, record.name)) {
                startOrRefreshMonitoring()
            } else {
                prefs.setEnabled(false)
                stopMonitoringAndSelf(clearPausedNotice = true)
            }
            return
        }
        val exec = executor ?: return
        if (exec.isShutdown) return
        val requestGeneration = generation
        val visible = appVisible.get()
        requestInFlight = true
        try {
            exec.execute {
                // Read only this origin's engine cookies off the main thread without spawning GeckoRuntime on cold restarts.
                val cookie = GeckoRuntimeHolder.getCookieHeader(origin, allowRuntimeBoot = false)
                val result = if (cookie.isNullOrBlank()) {
                    if (!GeckoRuntimeHolder.isRuntimeInitialized()) {
                        HeartbeatResult.SessionRequired
                    } else {
                        HeartbeatResult.Failure
                    }
                } else {
                    sendHeartbeat(origin, cookie, visible)
                }
                mainHandler.post { onHeartbeatResult(requestGeneration, result) }
            }
        } catch (_: RuntimeException) {
            requestInFlight = false
        }
    }

    private fun sendHeartbeat(origin: String, cookie: String, visible: Boolean): HeartbeatResult {
        var connection: HttpURLConnection? = null
        return try {
            val url = URL(origin + MANAGE_PATH)
            connection = url.openConnection() as? HttpURLConnection ?: return HeartbeatResult.Failure
            connection.requestMethod = "POST"
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.connectTimeout = REQUEST_TIMEOUT_MS
            connection.readTimeout = REQUEST_TIMEOUT_MS
            connection.doOutput = true
            connection.doInput = true
            connection.setRequestProperty("Content-Type", "application/json")
            connection.setRequestProperty("Accept", "application/json")
            connection.setRequestProperty("Origin", origin)
            connection.setRequestProperty("Cookie", cookie)
            val body = (if (visible) HEARTBEAT_VISIBLE else HEARTBEAT_HIDDEN).toByteArray(Charsets.UTF_8)
            connection.setFixedLengthStreamingMode(body.size)
            connection.outputStream.use { it.write(body) }
            val code = connection.responseCode
            if (NotificationPollPolicy.explicitlyRevoked(code, connection.getHeaderField("X-DSH-Access"))) {
                HeartbeatResult.Revoked
            } else if (code == HttpURLConnection.HTTP_OK) {
                val text = readLimited(connection.inputStream) ?: return HeartbeatResult.Failure
                val snapshot = parseSnapshot(text) ?: return HeartbeatResult.Failure
                HeartbeatResult.Success(snapshot)
            } else {
                // 401, 404, 429, 5xx and redirects are ordinary failures: back off and retry.
                HeartbeatResult.Failure
            }
        } catch (_: Exception) {
            // Network/TLS failures retry with backoff. Deliberately no logging of URLs, cookies or bodies.
            HeartbeatResult.Failure
        } finally {
            connection?.disconnect()
        }
    }

    private fun readLimited(input: InputStream): String? {
        return try {
            input.use { stream ->
                val out = ByteArrayOutputStream()
                val buffer = ByteArray(4096)
                while (true) {
                    val read = stream.read(buffer)
                    if (read < 0) break
                    if (out.size() + read > MAX_RESPONSE_BYTES) return null
                    out.write(buffer, 0, read)
                }
                out.toByteArray().toString(Charsets.UTF_8)
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun parseSnapshot(text: String): AttentionTracker.Snapshot? {
        return try {
            val root = JSONObject(text)
            if (!root.optBoolean("ok", false)) return null
            val pending = root.optJSONObject("pendingAttention") ?: return null
            val approvals = pending.optInt("approvals", 0)
            val questions = pending.optInt("questions", 0)
            val endedAt = when (val raw = pending.opt("lastTurnEndedAt")) {
                is Number -> raw.toLong()
                is String -> raw.toLongOrNull()
                else -> null
            }
            val kind = pending.optString("lastTurnEndKind", "").takeIf { it.isNotBlank() }
            AttentionTracker.Snapshot(approvals, questions, endedAt, kind)
        } catch (_: Exception) {
            null
        }
    }

    private fun onHeartbeatResult(resultGeneration: Int, result: HeartbeatResult) {
        requestInFlight = false
        if (destroyed) return
        if (resultGeneration != generation || !monitoring) {
            if (monitoring) {
                pollNowRequested = false
                schedulePoll(0L)
            }
            return
        }
        val outcome = when (result) {
            HeartbeatResult.Revoked -> NotificationPollPolicy.PollOutcome.Revoked
            HeartbeatResult.SessionRequired -> NotificationPollPolicy.PollOutcome.SessionRequired
            HeartbeatResult.Failure -> NotificationPollPolicy.PollOutcome.Failure
            is HeartbeatResult.Success -> {
                val hasNewEvents = handleSnapshot(result.snapshot)
                NotificationPollPolicy.PollOutcome.Success(
                    pendingCount = result.snapshot.approvals.coerceAtLeast(0) + result.snapshot.questions.coerceAtLeast(0),
                    hasNewEvents = hasNewEvents,
                    appVisible = appVisible.get(),
                )
            }
        }
        val pollNow = pollNowRequested
        pollNowRequested = false
        when (val action = pollPolicy.decide(outcome, pollNowRequested = pollNow)) {
            NotificationPollPolicy.NextAction.StopRevoked -> handleRevoked()
            NotificationPollPolicy.NextAction.PauseNeedsSession -> handleSessionRequired()
            is NotificationPollPolicy.NextAction.Schedule -> schedulePoll(action.delayMs)
        }
    }

    private fun handleSnapshot(snapshot: AttentionTracker.Snapshot): Boolean {
        val origin = activeOrigin ?: return false
        val foreground = appVisible.get()
        val events = tracker.onSnapshot(snapshot, foreground)
        for (event in events) {
            when (event) {
                is AttentionTracker.Event.ShowApproval -> {
                    if (!appVisible.get()) postApprovalNotification(origin, event.count, snapshot)
                }
                AttentionTracker.Event.DismissApproval -> cancelNotification(NOTIFICATION_ID_APPROVAL)
                is AttentionTracker.Event.ShowTaskEnd -> {
                    if (!appVisible.get()) postTaskNotification(origin, event.kind)
                }
            }
        }
        if (foreground || appVisible.get()) cancelNotification(NOTIFICATION_ID_APPROVAL)
        return events.isNotEmpty()
    }

    private fun onAppVisibilityChanged(visible: Boolean) {
        mainHandler.post {
            if (destroyed) return@post
            pollPolicy.onVisibilityChanged(visible)
            if (visible) cancelNotification(NOTIFICATION_ID_APPROVAL)
            if (monitoring) requestPollNow()
        }
    }

    private fun postApprovalNotification(origin: String, count: Int, snapshot: AttentionTracker.Snapshot) {
        val nm = notificationManager ?: return
        val questionOnly = snapshot.approvals <= 0 && snapshot.questions > 0
        val title = if (questionOnly) getString(R.string.notify_question_title) else getString(R.string.notify_approval_title)
        val text = if (questionOnly) {
            getString(R.string.notify_question_text, count)
        } else {
            getString(R.string.notify_approval_text, count)
        }
        val notification = Notification.Builder(this, CHANNEL_APPROVAL)
            .setSmallIcon(R.drawable.ic_stat_dsh)
            .setContentTitle(title)
            .setContentText(text)
            .setStyle(Notification.BigTextStyle().bigText(text))
            .setAutoCancel(true)
            .setContentIntent(openSessionPendingIntent(origin, REQUEST_OPEN_APPROVAL))
            .setCategory(Notification.CATEGORY_EVENT)
            .build()
        try {
            nm.notify(NOTIFICATION_ID_APPROVAL, notification)
        } catch (_: RuntimeException) {
            // Permission revoked in the meantime; polling continues and the next snapshot retries.
        }
    }

    private fun postTaskNotification(origin: String, kind: AttentionTracker.TaskEndKind) {
        val nm = notificationManager ?: return
        val (titleRes, textRes) = when (kind) {
            AttentionTracker.TaskEndKind.COMPLETED -> R.string.notify_task_completed_title to R.string.notify_task_completed_text
            AttentionTracker.TaskEndKind.ERROR -> R.string.notify_task_error_title to R.string.notify_task_error_text
            AttentionTracker.TaskEndKind.BLOCKED -> R.string.notify_task_blocked_title to R.string.notify_task_blocked_text
        }
        val notification = Notification.Builder(this, CHANNEL_TASK)
            .setSmallIcon(R.drawable.ic_stat_dsh)
            .setContentTitle(getString(titleRes))
            .setContentText(getString(textRes))
            .setAutoCancel(true)
            .setContentIntent(openSessionPendingIntent(origin, REQUEST_OPEN_TASK))
            .setCategory(Notification.CATEGORY_EVENT)
            .build()
        try {
            nm.notify(NOTIFICATION_ID_TASK, notification)
        } catch (_: RuntimeException) {
            // Permission revoked in the meantime.
        }
    }

    private fun buildStatusNotification(origin: String, hostName: String?): Notification {
        val name = hostName?.trim()?.takeIf { it.isNotEmpty() }
        val title = if (name != null) {
            getString(R.string.notify_status_title, name)
        } else {
            getString(R.string.notify_status_title_unknown_host)
        }
        val stopIntent = Intent(this, NotificationMonitorService::class.java).setAction(ACTION_STOP)
        val stopPendingIntent = PendingIntent.getService(
            this,
            requestCode(REQUEST_STOP_SERVICE, origin),
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val stopAction = Notification.Action.Builder(
            Icon.createWithResource(this, R.drawable.ic_stat_dsh),
            getString(R.string.notify_status_stop),
            stopPendingIntent,
        ).build()
        return Notification.Builder(this, CHANNEL_STATUS)
            .setSmallIcon(R.drawable.ic_stat_dsh)
            .setContentTitle(title)
            .setContentIntent(openSessionPendingIntent(origin, REQUEST_OPEN_STATUS))
            .setOngoing(true)
            .setShowWhen(false)
            .setOnlyAlertOnce(true)
            .setCategory(Notification.CATEGORY_SERVICE)
            .addAction(stopAction)
            .build()
    }

    private fun openSessionPendingIntent(origin: String, requestType: Int): PendingIntent {
        val intent = Intent(this, SessionWebViewActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            putExtra(EXTRA_ORIGIN, origin)
            putExtra(SessionWebViewActivity.EXTRA_FROM_NOTIFICATION, true)
        }
        return PendingIntent.getActivity(
            this,
            requestCode(requestType, origin),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    /** Stable for a given notification type + origin across calls and process restarts. */
    private fun requestCode(type: Int, origin: String): Int = origin.hashCode() * 31 + type

    private fun cancelNotification(id: Int) {
        try {
            notificationManager?.cancel(id)
        } catch (_: RuntimeException) {
        }
    }

    private fun postPausedNotification(origin: String, isTimeout: Boolean) {
        val nm = notificationManager ?: return
        val textRes = if (isTimeout) R.string.notify_paused_timeout_text else R.string.notify_paused_session_text
        val text = getString(textRes)
        val notification = Notification.Builder(this, CHANNEL_TASK)
            .setSmallIcon(R.drawable.ic_stat_dsh)
            .setContentTitle(getString(R.string.notify_paused_title))
            .setContentText(text)
            .setStyle(Notification.BigTextStyle().bigText(text))
            .setAutoCancel(true)
            .setContentIntent(openSessionPendingIntent(origin, REQUEST_OPEN_PAUSED))
            .setCategory(Notification.CATEGORY_STATUS)
            .build()
        try {
            nm.notify(NOTIFICATION_ID_PAUSED, notification)
        } catch (_: RuntimeException) {
            // Permission revoked in the meantime.
        }
    }

    private fun cancelAllNotifications(includePaused: Boolean = true) {
        cancelNotification(NOTIFICATION_ID_STATUS)
        cancelNotification(NOTIFICATION_ID_APPROVAL)
        cancelNotification(NOTIFICATION_ID_TASK)
        if (includePaused) cancelNotification(NOTIFICATION_ID_PAUSED)
    }

    private fun createNotificationChannels() {
        val nm = notificationManager ?: return
        val status = NotificationChannel(
            CHANNEL_STATUS,
            getString(R.string.notify_channel_status_name),
            NotificationManager.IMPORTANCE_MIN,
        ).apply {
            description = getString(R.string.notify_channel_status_desc)
            setShowBadge(false)
            enableLights(false)
            enableVibration(false)
            setSound(null, null)
        }
        val approval = NotificationChannel(
            CHANNEL_APPROVAL,
            getString(R.string.notify_channel_approval_name),
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = getString(R.string.notify_channel_approval_desc)
        }
        val task = NotificationChannel(
            CHANNEL_TASK,
            getString(R.string.notify_channel_task_name),
            NotificationManager.IMPORTANCE_DEFAULT,
        ).apply {
            description = getString(R.string.notify_channel_task_desc)
        }
        nm.createNotificationChannels(listOf(status, approval, task))
    }

    override fun onDestroy() {
        destroyed = true
        monitoring = false
        generation++
        mainHandler.removeCallbacksAndMessages(null)
        unregisterNetworkCallback()
        try {
            executor?.shutdownNow()
        } catch (_: RuntimeException) {
        }
        executor = null
        try {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } catch (_: RuntimeException) {
        }
        // A result queued just before an explicit stop must not leave an orphaned alert behind.
        // Keep any paused-notice notification posted during handleSessionRequired()/onTimeout().
        cancelAllNotifications(includePaused = false)
        if (runningInstance === this) runningInstance = null
        super.onDestroy()
    }

    private sealed interface HeartbeatResult {
        data class Success(val snapshot: AttentionTracker.Snapshot) : HeartbeatResult
        data object Revoked : HeartbeatResult
        data object SessionRequired : HeartbeatResult
        data object Failure : HeartbeatResult
    }

    companion object {
        const val ACTION_START = "com.winlin926.dshcarry.notify.action.START"
        const val ACTION_STOP = "com.winlin926.dshcarry.notify.action.STOP"

        /** Same extra key SessionWebViewActivity reads to open a host. */
        const val EXTRA_ORIGIN = SessionWebViewActivity.EXTRA_ORIGIN

        const val CHANNEL_STATUS = "dsh_bg_status"
        const val CHANNEL_APPROVAL = "dsh_approval"
        const val CHANNEL_TASK = "dsh_task"

        const val NOTIFICATION_ID_STATUS = 1001
        const val NOTIFICATION_ID_APPROVAL = 1002
        const val NOTIFICATION_ID_TASK = 1003
        const val NOTIFICATION_ID_PAUSED = 1004

        private const val MANAGE_PATH = "/api/dsh-remote-connect/manage"
        private const val REQUEST_TIMEOUT_MS = 5_000
        private const val MAX_RESPONSE_BYTES = 64 * 1024
        private const val HEARTBEAT_VISIBLE = "{\"action\":\"pushHeartbeat\",\"visible\":true}"
        private const val HEARTBEAT_HIDDEN = "{\"action\":\"pushHeartbeat\",\"visible\":false}"
        private const val REQUEST_OPEN_APPROVAL = 1
        private const val REQUEST_OPEN_TASK = 2
        private const val REQUEST_OPEN_STATUS = 3
        private const val REQUEST_STOP_SERVICE = 4
        private const val REQUEST_OPEN_PAUSED = 5

        private val appVisible = AtomicBoolean(false)

        @Volatile
        private var runningInstance: NotificationMonitorService? = null

        /** Activity onResume -> true, onPause -> false. Thread-safe; cancels approval alerts when foregrounded. */
        @JvmStatic
        fun setAppVisible(visible: Boolean) {
            appVisible.set(visible)
            runningInstance?.onAppVisibilityChanged(visible)
        }

        /** True when Android 13+ notification runtime permission is granted and notifications are enabled. */
        @JvmStatic
        fun hasNotificationPermission(context: Context): Boolean {
            val app = context.applicationContext
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                if (app.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    return false
                }
            }
            val nm = app.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            return nm?.areNotificationsEnabled() ?: false
        }

        /**
         * Starts (or re-delivers to) the foreground monitor using persisted prefs.
         * Returns false without throwing when notifications are not permitted, prefs are off/unconfigured,
         * or Android forbids the foreground-service start (e.g. ForegroundServiceStartNotAllowedException).
         */
        @JvmStatic
        fun start(context: Context): Boolean {
            val app = context.applicationContext
            val prefs = NotificationPrefs(app)
            if (!hasNotificationPermission(app)) {
                prefs.setEnabled(false)
                return false
            }
            if (!prefs.getEnabled() || prefs.getHostOrigin() == null) return false
            return try {
                app.startForegroundService(Intent(app, NotificationMonitorService::class.java).setAction(ACTION_START))
                true
            } catch (_: SecurityException) {
                prefs.setEnabled(false)
                false
            } catch (_: IllegalStateException) {
                // Includes ForegroundServiceStartNotAllowedException on Android 12+.
                prefs.setEnabled(false)
                false
            }
        }

        /**
         * Convenience for the UI toggle: validates permission + origin, persists the target, enables alerts and starts.
         * Request POST_NOTIFICATIONS before calling on Android 13+.
         */
        @JvmStatic
        fun enable(context: Context, origin: String, name: String?): Boolean {
            val app = context.applicationContext
            if (!hasNotificationPermission(app)) return false
            val prefs = NotificationPrefs(app)
            if (!prefs.setTarget(origin, name)) return false
            prefs.setEnabled(true)
            return start(app)
        }

        /** User-facing off switch: disables the persisted switch, clears our notifications, and stops the service. */
        @JvmStatic
        fun stop(context: Context) {
            val app = context.applicationContext
            NotificationPrefs(app).setEnabled(false)
            val nm = app.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
            if (nm != null) {
                nm.cancel(NOTIFICATION_ID_STATUS)
                nm.cancel(NOTIFICATION_ID_APPROVAL)
                nm.cancel(NOTIFICATION_ID_TASK)
                nm.cancel(NOTIFICATION_ID_PAUSED)
            }
            try {
                app.stopService(Intent(app, NotificationMonitorService::class.java).setAction(ACTION_STOP))
            } catch (_: RuntimeException) {
            }
        }
    }
}
