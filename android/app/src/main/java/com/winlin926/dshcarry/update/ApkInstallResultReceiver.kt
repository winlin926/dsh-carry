package com.winlin926.dshcarry.update

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build

/**
 * Receives callbacks from [PackageInstaller.Session.commit] via an explicit FLAG_MUTABLE PendingIntent.
 *
 * Registered with android:exported="false" in AndroidManifest.xml so only the system package installer
 * framework can invoke it.
 */
class ApkInstallResultReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent == null || intent.action != ACTION_INSTALL_RESULT) return
        val sessionId = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1)
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        val rawMessage = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)

        when (status) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                val confirmIntent = readConfirmIntent(intent)
                if (confirmIntent != null) {
                    ApkInstallSessionBus.dispatchPendingUserAction(
                        appContext = context.applicationContext ?: context,
                        sessionId = sessionId,
                        confirmIntent = confirmIntent,
                    )
                } else {
                    ApkInstallSessionBus.dispatchFailure(
                        sessionId = sessionId,
                        reason = InstallFailureReason.GENERIC,
                        rawMessage = rawMessage ?: "Missing confirmation intent",
                    )
                }
            }
            PackageInstaller.STATUS_SUCCESS -> {
                ApkUpdateInstaller.cleanupAllStaleUpdates(context.applicationContext ?: context)
                ApkInstallSessionBus.dispatchSuccess(sessionId)
            }
            PackageInstaller.STATUS_FAILURE_ABORTED -> {
                ApkInstallSessionBus.dispatchAborted(sessionId)
            }
            else -> {
                ApkInstallSessionBus.dispatchFailure(
                    sessionId = sessionId,
                    reason = ApkInstallPolicy.classifySessionFailure(status),
                    rawMessage = rawMessage,
                )
            }
        }
    }

    private fun readConfirmIntent(intent: Intent): Intent? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
        } else {
            @Suppress("DEPRECATION")
            intent.getParcelableExtra(Intent.EXTRA_INTENT)
        }

    companion object {
        const val ACTION_INSTALL_RESULT = "com.winlin926.dshcarry.action.APK_INSTALL_RESULT"
    }
}
