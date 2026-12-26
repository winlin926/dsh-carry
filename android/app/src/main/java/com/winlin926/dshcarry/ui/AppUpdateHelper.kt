package com.winlin926.dshcarry.ui

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings
import android.widget.Toast
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.data.HostStore
import com.winlin926.dshcarry.engine.BrowserEngineFactory
import com.winlin926.dshcarry.engine.LaunchTiming
import com.winlin926.dshcarry.net.HttpProbeCall
import com.winlin926.dshcarry.net.RouteAccess
import com.winlin926.dshcarry.update.UpdateTransfer
import com.winlin926.dshcarry.model.effectiveRoutes
import com.winlin926.dshcarry.net.HostUrlPolicy
import com.winlin926.dshcarry.update.HostUpdateRelay
import com.winlin926.dshcarry.update.InstallError
import com.winlin926.dshcarry.update.InstallFailureReason
import com.winlin926.dshcarry.update.UpdateCheckError
import com.winlin926.dshcarry.update.UpdateManifest
import java.net.URI

/** Shared host-accelerated update & system settings helpers reused by HostListActivity and SettingsActivity. */
internal object AppUpdateHelper {
    const val REPOSITORY_URL = "https://github.com/winlin926/dsh-carry"
    const val RELEASES_URL = "https://github.com/winlin926/dsh-carry/releases"

    private fun candidateUpdateOrigins(appContext: Context, preferredOrigin: String?, transfer: UpdateTransfer? = null): Sequence<String> {
        val ordered = LinkedHashSet<String>()
        val records = HostStore(appContext).getAll()
        val network = LaunchTiming.detectNetworkState(appContext)
        preferredOrigin?.let { raw ->
            HostUrlPolicy.normalizeHostOrigin(raw)?.let { normalized ->
                ordered.add(normalized)
                records.firstOrNull { it.origin == normalized || it.effectiveRoutes().any { r -> r.origin == normalized } }
                    ?.effectiveRoutes()
                    ?.forEach { ordered.add(it.origin) }
            }
        }
        for (record in records) {
            record.effectiveRoutes().forEach { ordered.add(it.origin) }
        }
        return ordered.asSequence().takeWhile { transfer?.cancelled != true }.filter { origin ->
            val host = runCatching { URI(origin).host }.getOrNull() ?: return@filter false
            if (!HostUrlPolicy.isPrivateOrLoopbackHost(host)) return@filter true
            if (network.physical == "none" || (network.physical == "cellular" && !network.vpn)) return@filter false
            // A private IP may now belong to a different computer. Never send a cookie to an
            // unverified candidate, including when a cellular VPN exposes a remote LAN.
            val separate = records.firstOrNull { it.origin == origin }
            val record = separate ?: records.firstOrNull { hostRecord ->
                hostRecord.effectiveRoutes().any { it.origin == origin }
            }
            RouteAccess.candidate(record, origin, separate) &&
                HttpProbeCall(origin, 450, 450).execute().matches(record?.fingerprint)
        }
    }

    fun fetchManifestFromPairedHosts(appContext: Context, preferredOrigin: String?): UpdateManifest? {
        val cookieStore = BrowserEngineFactory.cookieStore(appContext)
        for (origin in candidateUpdateOrigins(appContext, preferredOrigin)) {
            val cookie = runCatching { cookieStore.getCookieHeader(origin) }.getOrNull() ?: continue
            if (cookie.isBlank()) continue
            val manifest = HostUpdateRelay.fetchManifestFromHost(origin, cookie)
            if (manifest != null) return manifest
        }
        return null
    }

    fun prepareLanApkDownload(
        appContext: Context,
        preferredOrigin: String?,
        manifest: UpdateManifest,
        transfer: UpdateTransfer,
        onPreparing: () -> Unit,
    ): Pair<String, String>? {
        val cookieStore = BrowserEngineFactory.cookieStore(appContext)
        for (origin in candidateUpdateOrigins(appContext, preferredOrigin, transfer)) {
            if (transfer.cancelled) break
            val host = runCatching { URI(origin).host }.getOrNull() ?: continue
            if (!HostUrlPolicy.isPrivateOrLoopbackHost(host)) continue
            val cookie = runCatching { cookieStore.getCookieHeader(origin) }.getOrNull() ?: continue
            if (cookie.isBlank()) continue
            onPreparing()
            val lanUrl = HostUpdateRelay.prepareLanApkUrl(origin, cookie, manifest, transfer)
            if (lanUrl != null) return origin to lanUrl
        }
        return null
    }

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
