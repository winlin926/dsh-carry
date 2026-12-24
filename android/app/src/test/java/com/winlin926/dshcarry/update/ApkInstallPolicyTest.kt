package com.winlin926.dshcarry.update

import android.content.pm.PackageInstaller
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class ApkInstallPolicyTest {
    @get:Rule
    val tempFolder = TemporaryFolder()

    @Test
    fun honorHuaweiOppoVivoSamsungAndPixelDefaultToSession() {
        val sessionVendors = listOf(
            "HONOR" to "HONOR",
            "HUAWEI" to "HUAWEI",
            "OPPO" to "OPPO",
            "OnePlus" to "OnePlus",
            "realme" to "realme",
            "vivo" to "vivo",
            "vivo" to "iQOO",
            "samsung" to "samsung",
            "Google" to "google",
        )
        for ((manufacturer, brand) in sessionVendors) {
            assertEquals(
                "Expected SESSION for $manufacturer/$brand",
                InstallMethod.SESSION,
                ApkInstallPolicy.preferredMethod(
                    manufacturer = manufacturer,
                    brand = brand,
                    miuiVersionName = null,
                ),
            )
        }
    }

    @Test
    fun xiaomiHyperOsAndMiuiDefaultToLegacyIntent() {
        assertEquals(
            InstallMethod.LEGACY_INTENT,
            ApkInstallPolicy.preferredMethod(manufacturer = "Xiaomi", brand = "Xiaomi", miuiVersionName = null),
        )
        assertEquals(
            InstallMethod.LEGACY_INTENT,
            ApkInstallPolicy.preferredMethod(manufacturer = "Xiaomi", brand = "Redmi", miuiVersionName = null),
        )
        assertEquals(
            InstallMethod.LEGACY_INTENT,
            ApkInstallPolicy.preferredMethod(manufacturer = "Xiaomi", brand = "POCO", miuiVersionName = null),
        )
        assertEquals(
            InstallMethod.LEGACY_INTENT,
            ApkInstallPolicy.preferredMethod(manufacturer = "Generic", brand = "Generic", miuiVersionName = "V816"),
        )
    }

    @Test
    fun alternateMethodSwitchesBetweenSessionAndLegacyIntent() {
        assertEquals(InstallMethod.LEGACY_INTENT, ApkInstallPolicy.alternateMethod(InstallMethod.SESSION))
        assertEquals(InstallMethod.SESSION, ApkInstallPolicy.alternateMethod(InstallMethod.LEGACY_INTENT))
    }

    @Test
    fun classifySessionFailureMapsAllPackageInstallerErrorCodes() {
        assertEquals(
            InstallFailureReason.BLOCKED,
            ApkInstallPolicy.classifySessionFailure(PackageInstaller.STATUS_FAILURE_BLOCKED),
        )
        assertEquals(
            InstallFailureReason.CONFLICT,
            ApkInstallPolicy.classifySessionFailure(PackageInstaller.STATUS_FAILURE_CONFLICT),
        )
        assertEquals(
            InstallFailureReason.INCOMPATIBLE,
            ApkInstallPolicy.classifySessionFailure(PackageInstaller.STATUS_FAILURE_INCOMPATIBLE),
        )
        assertEquals(
            InstallFailureReason.INVALID,
            ApkInstallPolicy.classifySessionFailure(PackageInstaller.STATUS_FAILURE_INVALID),
        )
        assertEquals(
            InstallFailureReason.STORAGE,
            ApkInstallPolicy.classifySessionFailure(PackageInstaller.STATUS_FAILURE_STORAGE),
        )
        assertEquals(
            InstallFailureReason.GENERIC,
            ApkInstallPolicy.classifySessionFailure(PackageInstaller.STATUS_FAILURE),
        )
    }

    @Test
    fun cleanupStaleApksKeepsTargetAndRemovesLegacyAndUnrelatedPartialUpdates() {
        val filesUpdates = tempFolder.newFolder("files-updates")
        val cacheUpdates = tempFolder.newFolder("cache-updates")

        val keepApk = File(filesUpdates, "dsh-carry-v1.3.3.apk").apply { writeText("new") }
        val oldApk = File(filesUpdates, "dsh-carry-v1.3.2.apk").apply { writeText("old") }
        val stalePart = File(filesUpdates, "dsh-carry-v1.3.3.apk.part").apply { writeText("part") }
        val unrelated = File(filesUpdates, "other.txt").apply { writeText("keep") }
        val legacyCacheApk = File(cacheUpdates, "dsh-carry-v1.3.3.apk").apply { writeText("legacy") }

        ApkInstallPolicy.cleanupStaleApks(
            directories = listOf(filesUpdates, cacheUpdates),
            keepDirectory = filesUpdates,
            keepFileName = keepApk.name,
        )

        assertTrue(keepApk.exists())
        assertTrue(unrelated.exists())
        assertFalse(oldApk.exists())
        assertFalse(stalePart.exists())
        assertFalse(legacyCacheApk.exists())
    }
}
