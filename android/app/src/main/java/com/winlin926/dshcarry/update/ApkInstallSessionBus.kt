package com.winlin926.dshcarry.update

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import java.lang.ref.WeakReference

/** Lifecycle events emitted by [ApkInstallResultReceiver] for an active PackageInstaller session. */
sealed interface ApkInstallEvent {
    data class PendingUserAction(
        val sessionId: Int,
        val confirmIntent: Intent,
    ) : ApkInstallEvent

    data class Succeeded(val sessionId: Int) : ApkInstallEvent

    data class Aborted(val sessionId: Int) : ApkInstallEvent

    data class Failed(
        val sessionId: Int,
        val reason: InstallFailureReason,
        val rawMessage: String?,
        val manifest: UpdateManifest?,
        val method: InstallMethod,
    ) : ApkInstallEvent
}

/**
 * Lightweight main-thread coordinator bridging [ApkInstallResultReceiver] callbacks to whichever
 * foreground Activity (HostListActivity or SettingsActivity) initiated the in-app update.
 *
 * Holds only a [WeakReference] to the foreground Activity so Activities are never leaked.
 */
object ApkInstallSessionBus {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val lock = Any()

    private var foregroundActivityRef: WeakReference<Activity>? = null
    private var listener: ((ApkInstallEvent) -> Unit)? = null
    private var activeSessionId: Int = -1
    private var activeManifest: UpdateManifest? = null
    private var activeMethod: InstallMethod = InstallMethod.SESSION
    private var pendingFailure: ApkInstallEvent.Failed? = null

    fun registerActiveSession(sessionId: Int, manifest: UpdateManifest, method: InstallMethod) {
        synchronized(lock) {
            activeSessionId = sessionId
            activeManifest = manifest
            activeMethod = method
            pendingFailure = null
        }
    }

    fun attachForeground(activity: Activity, onEvent: (ApkInstallEvent) -> Unit) {
        val replayFailure: ApkInstallEvent.Failed?
        synchronized(lock) {
            foregroundActivityRef = WeakReference(activity)
            listener = onEvent
            replayFailure = pendingFailure
            pendingFailure = null
        }
        if (replayFailure != null) {
            mainHandler.post { onEvent(replayFailure) }
        }
    }

    fun detachForeground(activity: Activity) {
        synchronized(lock) {
            if (foregroundActivityRef?.get() === activity) {
                foregroundActivityRef = null
                listener = null
            }
        }
    }

    fun dispatchPendingUserAction(appContext: Context, sessionId: Int, confirmIntent: Intent) {
        mainHandler.post {
            val activity = synchronized(lock) { foregroundActivityRef?.get() }
            if (activity != null && !activity.isFinishing && !activity.isDestroyed) {
                try {
                    activity.startActivity(confirmIntent)
                    return@post
                } catch (_: Throwable) {
                    // Fall through to applicationContext launch below.
                }
            }
            try {
                confirmIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                appContext.startActivity(confirmIntent)
            } catch (e: Throwable) {
                dispatchFailure(
                    sessionId = sessionId,
                    reason = InstallFailureReason.GENERIC,
                    rawMessage = e.message,
                )
            }
        }
    }

    fun dispatchSuccess(sessionId: Int) {
        val currentListener = synchronized(lock) {
            if (activeSessionId == sessionId) {
                activeSessionId = -1
                activeManifest = null
                pendingFailure = null
            }
            listener
        }
        if (currentListener != null) {
            mainHandler.post { currentListener(ApkInstallEvent.Succeeded(sessionId)) }
        }
    }

    fun dispatchAborted(sessionId: Int) {
        val currentListener = synchronized(lock) {
            if (activeSessionId == sessionId) {
                activeSessionId = -1
                pendingFailure = null
            }
            listener
        }
        if (currentListener != null) {
            mainHandler.post { currentListener(ApkInstallEvent.Aborted(sessionId)) }
        }
    }

    fun dispatchFailure(sessionId: Int, reason: InstallFailureReason, rawMessage: String?) {
        val event: ApkInstallEvent.Failed
        val currentListener: ((ApkInstallEvent) -> Unit)?
        synchronized(lock) {
            val manifest = activeManifest
            val method = activeMethod
            if (activeSessionId == sessionId) {
                activeSessionId = -1
            }
            event = ApkInstallEvent.Failed(
                sessionId = sessionId,
                reason = reason,
                rawMessage = rawMessage,
                manifest = manifest,
                method = method,
            )
            currentListener = listener
            if (currentListener == null) {
                pendingFailure = event
            }
        }
        if (currentListener != null) {
            mainHandler.post { currentListener(event) }
        }
    }
}
