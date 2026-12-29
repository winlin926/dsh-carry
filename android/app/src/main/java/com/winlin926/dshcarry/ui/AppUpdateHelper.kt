package com.winlin926.dshcarry.ui

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.res.Resources
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings
import android.widget.Toast
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.update.InstallError
import com.winlin926.dshcarry.update.InstallFailureReason
import com.winlin926.dshcarry.update.UpdateCheckError
import com.winlin926.dshcarry.update.UpdateManifest
import java.util.Locale

/** UI messages, installer launch and system settings shared by update screens. */
internal object AppUpdateHelper {
    const val REPOSITORY_URL = "https://github.com/winlin926/dsh-carry"
    const val RELEASES_URL = "https://github.com/winlin926/dsh-carry/releases"

    fun updateCheckErrorMessage(context: Context, code: UpdateCheckError): String = when (code) {
        UpdateCheckError.INVALID_MIN_SDK -> context.getString(R.string.update_check_error_sdk)
        UpdateCheckError.INVALID_VERSION -> context.getString(R.string.update_check_error_version)
        UpdateCheckError.INVALID_NOTES -> context.getString(R.string.update_check_error_notes)
        UpdateCheckError.TIMEOUT -> context.getString(R.string.update_check_error_timeout)
        UpdateCheckError.NETWORK -> context.getString(R.string.update_check_error_network)
        UpdateCheckError.HTTP -> context.getString(R.string.update_check_error_http)
        UpdateCheckError.BLOCKED_URL, UpdateCheckError.TOO_MANY_REDIRECTS -> context.getString(R.string.update_check_error_blocked)
        UpdateCheckError.INVALID_MANIFEST, UpdateCheckError.RESPONSE_TOO_LARGE -> context.getString(R.string.update_check_error_invalid)
    }

    fun installErrorMessage(context: Context, code: InstallError): String = when (code) {
        InstallError.HASH_MISMATCH -> context.getString(R.string.update_install_error_checksum)
        InstallError.SIGNER_MISMATCH, InstallError.INSTALLED_SIGNER_UNAVAILABLE,
        InstallError.ARCHIVE_SIGNER_UNAVAILABLE -> context.getString(R.string.update_install_error_signer)
        InstallError.TOO_LARGE -> context.getString(R.string.update_install_error_too_large)
        InstallError.SIZE_MISMATCH -> context.getString(R.string.update_install_error_size)
        InstallError.NETWORK -> context.getString(R.string.update_install_error_network)
        InstallError.TIMEOUT -> context.getString(R.string.update_install_error_timeout)
        InstallError.HTTP -> context.getString(R.string.update_install_error_http)
        InstallError.BLOCKED_URL, InstallError.TOO_MANY_REDIRECTS -> context.getString(R.string.update_install_error_blocked)
        InstallError.PROVIDER_UNAVAILABLE, InstallError.INSTALLER_UNAVAILABLE -> context.getString(R.string.update_install_error_installer)
        InstallError.STORAGE -> context.getString(R.string.update_install_error_storage)
    }

    fun sessionFailureMessage(context: Context, reason: InstallFailureReason): String = when (reason) {
        InstallFailureReason.BLOCKED -> context.getString(R.string.update_install_session_blocked)
        InstallFailureReason.CONFLICT -> context.getString(R.string.update_install_session_conflict)
        InstallFailureReason.INCOMPATIBLE -> context.getString(R.string.update_install_session_incompatible)
        InstallFailureReason.INVALID -> context.getString(R.string.update_install_session_invalid)
        InstallFailureReason.STORAGE -> context.getString(R.string.update_install_session_storage)
        InstallFailureReason.GENERIC -> context.getString(R.string.update_install_session_generic)
    }

    /** Launches an APK installer intent from a foreground Activity (preferred on Android 14+). */
    fun launchApkInstallerFromActivity(activity: Activity, intent: Intent): Boolean = try {
        activity.startActivity(intent)
        true
    } catch (_: ActivityNotFoundException) {
        false
    } catch (_: SecurityException) {
        false
    } catch (_: RuntimeException) {
        false
    }

    fun openInstallPermissionSettings(activity: Activity, intent: Intent) {
        try {
            activity.startActivity(intent)
        } catch (_: Exception) {
            Toast.makeText(activity, R.string.update_install_settings_unavailable, Toast.LENGTH_SHORT).show()
            return
        }
        Toast.makeText(activity, R.string.update_install_permission_toast, Toast.LENGTH_LONG).show()
    }

    fun isBatteryOptimizationIgnored(context: Context): Boolean = try {
        val powerManager = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
        powerManager?.isIgnoringBatteryOptimizations(context.packageName) == true
    } catch (_: Exception) {
        false
    }

    fun openBatteryOptimizationSettings(context: Context) {
        try {
            context.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
            return
        } catch (_: Exception) {
            // Some ROMs do not expose this screen; fall back to the app details page.
        }
        try {
            context.startActivity(
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                    .setData(Uri.fromParts("package", context.packageName, null)),
            )
        } catch (_: Exception) {
            Toast.makeText(context, context.getString(R.string.hostlist_battery_settings_unavailable), Toast.LENGTH_SHORT).show()
        }
    }

    fun openExternalUrl(context: Context, url: String) {
        try {
            context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(context, context.getString(R.string.toast_no_browser), Toast.LENGTH_SHORT).show()
        } catch (_: Exception) {
            Toast.makeText(context, context.getString(R.string.toast_no_browser), Toast.LENGTH_SHORT).show()
        }
    }
}

internal fun formatUpdateSize(bytes: Long): String = when {
    bytes >= 1024L * 1024L -> String.format(Locale.US, "%.1f MB", bytes / (1024.0 * 1024.0))
    bytes >= 1024L -> String.format(Locale.US, "%.1f KB", bytes / 1024.0)
    else -> "$bytes B"
}

internal fun releaseNotesForCurrentLocale(resources: Resources, manifest: UpdateManifest): String {
    val language = resources.configuration.locales[0].language.lowercase(Locale.ROOT)
    return if (language.startsWith("zh")) manifest.notes.zh else manifest.notes.en
}
