package com.winlin926.dshcarry.update

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AppUpdateStoreTest {
    private val sampleManifest = UpdateManifest(
        schemaVersion = 1,
        packageId = UpdateManifest.PACKAGE_ID,
        versionCode = 10303,
        versionName = "1.3.3",
        minSdk = 26,
        apkUrl = "https://github.com/winlin926/dsh-carry/releases/download/v1.3.3/dsh-carry-v1.3.3.apk",
        size = 78_500_000L,
        sha256 = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
        signerSha256 = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210",
        publishedAt = "2026-12-25T03:00:00Z",
        notes = UpdateManifest.Notes(
            zh = "第一行 \"引号\" 与 \\反斜杠\\\n第二行更新说明",
            en = "Line 1 with \"quotes\"\nLine 2 release notes",
        ),
    )

    @Test
    fun serializeManifestRoundTripsThroughStrictParser() {
        val json = AppUpdateStore.serializeManifest(sampleManifest)
        val parsed = UpdateManifest.parse(json)
        assertEquals(sampleManifest, parsed)
    }

    @Test
    fun shouldSkipAutoPromptSuppressesSkippedVersionButNotNewerReleases() {
        assertFalse(AppUpdateStore.shouldSkipAutoPrompt(versionCode = 10303, skippedVersionCode = 0))
        assertTrue(AppUpdateStore.shouldSkipAutoPrompt(versionCode = 10303, skippedVersionCode = 10303))
        assertTrue(AppUpdateStore.shouldSkipAutoPrompt(versionCode = 10302, skippedVersionCode = 10303))
        assertFalse(AppUpdateStore.shouldSkipAutoPrompt(versionCode = 10304, skippedVersionCode = 10303))
    }
}
