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
        val confirm = if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) readConfirmIntent(intent) else null
        AppUpdateManager.installResult(context.applicationContext ?: context, sessionId, status, confirm)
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
