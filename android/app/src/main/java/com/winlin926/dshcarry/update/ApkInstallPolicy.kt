package com.winlin926.dshcarry.update

import android.content.pm.PackageInstaller
import android.os.Build
import java.io.File
import java.util.Locale

/** Delivery method used after an update APK passes download, hash, and signer verification. */
enum class InstallMethod {
    /**
     * Modern PackageInstaller.Session API: streams the verified APK into a system-managed staging
     * directory before showing the confirmation prompt. Avoids FileProvider URI grant loss and
     * self-update staging failures on MagicOS, HarmonyOS, ColorOS, OriginOS, One UI, and AOSP.
     */
    SESSION,

    /**
     * Hardened ACTION_VIEW + FileProvider intent: preferred on MIUI / HyperOS where the security
     * center may intercept or silence PackageInstaller sessions, and used as compatibility fallback.
     */
    LEGACY_INTENT,
}

/** Normalized failure category mapped from PackageInstaller.EXTRA_STATUS. */
enum class InstallFailureReason {
    BLOCKED,
    CONFLICT,
    INCOMPATIBLE,
    INVALID,
    STORAGE,
    GENERIC,
}

/** Pure, JVM-testable OEM installer strategy, status classification, and APK cleanup helpers. */
object ApkInstallPolicy {
    private val XIAOMI_BRANDS = setOf("xiaomi", "redmi", "poco", "blackshark")

    /**
     * Picks the most reliable default installer method for the current device ROM.
     *
     * Xiaomi MIUI / HyperOS devices frequently intercept or swallow PackageInstaller sessions
     * when system optimization is enabled, so they default to the hardened ACTION_VIEW path.
     * Honor MagicOS, Huawei, OPPO, vivo, Samsung, and AOSP devices default to PackageInstaller.Session.
     */
    fun preferredMethod(
        manufacturer: String = Build.MANUFACTURER.orEmpty(),
        brand: String = Build.BRAND.orEmpty(),
        miuiVersionName: String? = readSystemProperty("ro.miui.ui.version.name"),
    ): InstallMethod {
        if (!miuiVersionName.isNullOrBlank()) return InstallMethod.LEGACY_INTENT
        val normalizedManufacturer = manufacturer.trim().lowercase(Locale.ROOT)
        val normalizedBrand = brand.trim().lowercase(Locale.ROOT)
        if (normalizedManufacturer in XIAOMI_BRANDS || normalizedBrand in XIAOMI_BRANDS) {
            return InstallMethod.LEGACY_INTENT
        }
        return InstallMethod.SESSION
    }

    /** Returns the opposite install method for one-tap compatibility retry. */
    fun alternateMethod(current: InstallMethod): InstallMethod = when (current) {
        InstallMethod.SESSION -> InstallMethod.LEGACY_INTENT
        InstallMethod.LEGACY_INTENT -> InstallMethod.SESSION
    }

    /** Maps PackageInstaller.EXTRA_STATUS codes into stable failure categories. */
    fun classifySessionFailure(status: Int): InstallFailureReason = when (status) {
        PackageInstaller.STATUS_FAILURE_BLOCKED -> InstallFailureReason.BLOCKED
        PackageInstaller.STATUS_FAILURE_CONFLICT -> InstallFailureReason.CONFLICT
        PackageInstaller.STATUS_FAILURE_INCOMPATIBLE -> InstallFailureReason.INCOMPATIBLE
        PackageInstaller.STATUS_FAILURE_INVALID -> InstallFailureReason.INVALID
        PackageInstaller.STATUS_FAILURE_STORAGE -> InstallFailureReason.STORAGE
        else -> InstallFailureReason.GENERIC
    }

    /**
     * Deletes stale APK and partial download files in [directories], keeping only [keepFileName]
     * inside [keepDirectory] when specified. Never throws.
     */
    fun cleanupStaleApks(
        directories: List<File>,
        keepDirectory: File? = null,
        keepFileName: String? = null,
    ) {
        val keepDirPath = keepDirectory?.let { target -> runCatching { target.canonicalPath }.getOrElse { target.absolutePath } }
        for (dir in directories) {
            if (!dir.isDirectory) continue
            val dirPath = runCatching { dir.canonicalPath }.getOrElse { dir.absolutePath }
            val files = dir.listFiles() ?: continue
            for (file in files) {
                if (!file.isFile) continue
                val name = file.name
                val isUpdateArtifact = name.startsWith("dsh-carry-v") &&
                    (name.endsWith(".apk") || name.endsWith(".apk.part"))
                if (!isUpdateArtifact) continue
                if (keepFileName != null && keepDirPath != null && dirPath == keepDirPath && name == keepFileName) {
                    continue
                }
                runCatching { file.delete() }
            }
        }
    }

    private fun readSystemProperty(key: String): String? = try {
        val systemProperties = Class.forName("android.os.SystemProperties")
        val get = systemProperties.getMethod("get", String::class.java, String::class.java)
        (get.invoke(null, key, "") as? String)?.trim()?.takeIf { it.isNotEmpty() }
    } catch (_: Throwable) {
        null
    }
}
