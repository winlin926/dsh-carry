package com.winlin926.dshcarry.update

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

class HostUpdateRelayTest {
    private val validToken = "a".repeat(43)
    private val validSha = "0123456789abcdef".repeat(4)
    private val validSigner = "fedcba9876543210".repeat(4)

    private fun sampleManifestJson(versionCode: Int = 10400, versionName: String = "1.4.0"): String = """
        {
          "schemaVersion": 1,
          "packageId": "com.winlin926.dshcarry",
          "versionCode": $versionCode,
          "versionName": "$versionName",
          "minSdk": 26,
          "apkUrl": "https://github.com/winlin926/dsh-carry/releases/download/v$versionName/dsh-carry-v$versionName.apk",
          "size": 12345678,
          "sha256": "$validSha",
          "signerSha256": "$validSigner",
          "publishedAt": "2026-12-24T12:00:00Z",
          "notes": { "zh": "更新内容", "en": "Release notes" }
        }
    """.trimIndent()

    @Test
    fun `validateLanDownloadUrl accepts exact same-origin private LAN token path`() {
        val url = "http://192.168.8.176:43128/rc/app-download/$validToken"
        assertEquals(url, HostUpdateRelay.validateLanDownloadUrl(url, "http://192.168.8.176:43128"))
    }

    @Test
    fun `validateLanDownloadUrl rejects public hosts cross-origin query and bad tokens`() {
        val url = "http://192.168.8.176:43128/rc/app-download/$validToken"
        assertNull(HostUpdateRelay.validateLanDownloadUrl("https://public.example/rc/app-download/$validToken", "https://public.example"))
        assertNull(HostUpdateRelay.validateLanDownloadUrl(url, "http://192.168.8.177:43128"))
        assertNull(HostUpdateRelay.validateLanDownloadUrl("$url?x=1", "http://192.168.8.176:43128"))
        assertNull(HostUpdateRelay.validateLanDownloadUrl("http://192.168.8.176:43128/rc/app-download/short", "http://192.168.8.176:43128"))
        assertNull(HostUpdateRelay.validateLanDownloadUrl("http://192.168.8.176:43128/other/$validToken", "http://192.168.8.176:43128"))
    }

    @Test
    fun `parseHostAppInfoManifest extracts and validates embedded manifest`() {
        val response = """{"ok":true,"status":"available","manifest":${sampleManifestJson()}}"""
        val parsed = HostUpdateRelay.parseHostAppInfoManifest(response)
        assertNotNull(parsed)
        assertEquals("1.4.0", parsed!!.versionName)
        assertEquals(10400, parsed.versionCode)

        assertNull(HostUpdateRelay.parseHostAppInfoManifest("""{"ok":true,"status":"not-published"}"""))
        assertNull(HostUpdateRelay.parseHostAppInfoManifest("""{"ok":false,"status":"error"}"""))
    }

    @Test
    fun `parseLanPrepareResponse requires matching size versionCode sha256 and same-origin url`() {
        val expected = UpdateManifest.parse(sampleManifestJson())
        val good = """
            {
              "ok": true,
              "url": "http://192.168.8.176:43128/rc/app-download/$validToken",
              "versionName": "1.4.0",
              "versionCode": 10400,
              "size": 12345678,
              "sha256": "$validSha",
              "expiresAt": 1999999999000
            }
        """.trimIndent()
        assertEquals(
            "http://192.168.8.176:43128/rc/app-download/$validToken",
            HostUpdateRelay.parseLanPrepareResponse(good, "http://192.168.8.176:43128", expected),
        )

        val wrongSha = good.replace(validSha, "a".repeat(64))
        assertNull(HostUpdateRelay.parseLanPrepareResponse(wrongSha, "http://192.168.8.176:43128", expected))

        val wrongOrigin = good.replace("192.168.8.176", "192.168.8.99")
        assertNull(HostUpdateRelay.parseLanPrepareResponse(wrongOrigin, "http://192.168.8.176:43128", expected))
    }

    @Test
    fun manualCheckSharesTheBackgroundResultWithoutRepeatingTheRequestOrNotice() {
        val progress = mutableListOf<Boolean>()
        val replies = mutableListOf<ManualCheckOutcome>()
        val checks = UpdateChecks { progress.add(it) }
        lateinit var finish: (ManualCheckOutcome?) -> Unit
        checks.request(false, null) { _, complete -> finish = complete }
        assertTrue(progress.isEmpty())
        checks.request(false, { replies.add(it) }) { _, _ -> error("Duplicate check") }
        checks.request(false, null) { _, _ -> error("Duplicate check") }
        assertEquals(listOf(true), progress)
        val failure = ManualCheckOutcome.Failed(UpdateCheckError.TIMEOUT)
        finish(failure)
        assertEquals(listOf(failure), replies)
        assertEquals(listOf(true, false), progress)
        checks.request(false, null) { _, complete -> complete(ManualCheckOutcome.UpToDate) }
        assertEquals(listOf(failure), replies)
        assertEquals(listOf(true, false), progress)
    }

    @Test
    fun throttledBackgroundCheckDoesNotSwallowAManualTap() {
        val progress = mutableListOf<Boolean>()
        val checks = UpdateChecks { progress.add(it) }
        val requests = mutableListOf<Boolean>()
        lateinit var finish: (ManualCheckOutcome?) -> Unit
        checks.request(false, null) { force, complete ->
            requests.add(force)
            finish = complete
        }
        var result: ManualCheckOutcome? = null
        checks.request(false, { result = it }) { _, _ -> error("Duplicate check") }
        finish(null)
        assertEquals(listOf(false, true), requests)
        finish(ManualCheckOutcome.UpToDate)
        assertEquals(ManualCheckOutcome.UpToDate, result)
        assertEquals(listOf(true, false), progress)
    }

    @Test
    fun `UpdateChecker uses hostFallback when direct sources fail and prevents downgrade`() {
        val failingTransport = UpdateTransport { _, _, _ -> throw IOException("network unreachable") }
        val checker = UpdateChecker(
            preferences = null,
            currentVersionCode = 10300,
            clock = { 10_000L },
            transport = failingTransport,
        )
        val manifest = UpdateManifest.parse(sampleManifestJson(versionCode = 10400, versionName = "1.4.0"))
        val available = checker.checkBlocking(force = true, hostFallback = { manifest })
        assertTrue(available is UpdateCheckResult.Available)
        assertEquals("1.4.0", (available as UpdateCheckResult.Available).manifest.versionName)

        val older = UpdateManifest.parse(sampleManifestJson(versionCode = 10200, versionName = "1.2.0"))
        val upToDate = checker.checkBlocking(force = true, hostFallback = { older })
        assertTrue(upToDate is UpdateCheckResult.UpToDate)
    }
}
