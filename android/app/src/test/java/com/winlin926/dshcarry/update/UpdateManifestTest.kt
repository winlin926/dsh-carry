package com.winlin926.dshcarry.update

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.json.JSONArray
import org.json.JSONObject

class UpdateManifestTest {
    private val sha = "ab".repeat(32)
    private val signer = "cd".repeat(32)
    private val upperSha = sha.uppercase()
    private val upperSigner = signer.uppercase()
    private val sha63 = "a".repeat(63)
    private val sha65 = "a".repeat(65)
    private val nonHex64 = "g".repeat(64)
    private val shaColoned = sha.chunked(2).joinToString(":")
    private val shaSpace = sha.dropLast(2) + "  "
    private val shaPrefixed = "0x" + sha.dropLast(2)
    private val longVersionName = "a".repeat(65)

    private fun manifestJson(
        overrides: Map<String, String> = emptyMap(),
        remove: Set<String> = emptySet(),
    ): String {
        val fields = linkedMapOf(
            "schemaVersion" to "1",
            "packageId" to "\"com.winlin926.dshcarry\"",
            "versionCode" to "10203",
            "versionName" to "\"1.2.3\"",
            "minSdk" to "26",
            "apkUrl" to "\"https://github.com/winlin926/dsh-carry/releases/download/v1.2.3/dsh-carry-v1.2.3.apk\"",
            "size" to "12345",
            "sha256" to "\"$sha\"",
            "signerSha256" to "\"$signer\"",
            "publishedAt" to "\"2026-01-01T00:00:00.000Z\"",
            "notes" to "{\"zh\":\"中文说明\",\"en\":\"English notes\"}",
        )
        for (key in remove) fields.remove(key)
        fields.putAll(overrides)
        return fields.entries.joinToString(prefix = "{", postfix = "}", separator = ",") { (key, value) ->
            "\"$key\":$value"
        }
    }

    private fun assertError(code: UpdateManifestError, json: String) {
        val error = assertThrows(UpdateManifestException::class.java) { UpdateManifest.parse(json) }
        assertEquals("unexpected error code for: $json", code, error.code)
    }

    @Test
    fun parsesValidManifestAndNormalizesHex() {
        val manifest = UpdateManifest.parse(
            manifestJson(
                overrides = mapOf(
                    "sha256" to "\"$upperSha\"",
                    "signerSha256" to "\"$upperSigner\"",
                    "size" to "167772160",
                    "minSdk" to "36",
                    "publishedAt" to "\"2026-01-02T03:04:05+08:00\"",
                ),
            ),
        )
        assertEquals(1, manifest.schemaVersion)
        assertEquals("com.winlin926.dshcarry", manifest.packageId)
        assertEquals(10203, manifest.versionCode)
        assertEquals("1.2.3", manifest.versionName)
        assertEquals(36, manifest.minSdk)
        assertEquals("https://github.com/winlin926/dsh-carry/releases/download/v1.2.3/dsh-carry-v1.2.3.apk", manifest.apkUrl)
        assertEquals(167772160L, manifest.size)
        assertEquals(sha, manifest.sha256)
        assertEquals(signer, manifest.signerSha256)
        assertEquals("2026-01-02T03:04:05+08:00", manifest.publishedAt)
        assertEquals(UpdateManifest.Notes(zh = "中文说明", en = "English notes"), manifest.notes)
    }

    @Test
    fun parsesEscapedNotesAndBoundarySize() {
        val manifest = UpdateManifest.parse(
            manifestJson(
                overrides = mapOf(
                    "size" to "1",
                    "notes" to
                        "{\"zh\":\"\\u4e2d\\u6587\\n\\\"quoted\\\"\",\"en\":\"line1\\nline2\\t\\\\path\"}",
                ),
            ),
        )
        assertEquals(1L, manifest.size)
        assertEquals("中文\n\"quoted\"", manifest.notes.zh)
        assertEquals("line1\nline2\t\\path", manifest.notes.en)
    }

    @Test
    fun allowsEveryWhitelistedHostOverHttps443Only() {
        val hosts = listOf(
            "github.com",
            "api.github.com",
            "objects.githubusercontent.com",
            "release-assets.githubusercontent.com",
            "raw.githubusercontent.com",
            "cdn.jsdelivr.net",
        )
        for (host in hosts) {
            val url = "https://$host/owner/repo/releases/download/v1.2.3/app.apk?token=abc"
            assertEquals(url, UpdateManifest.parse(manifestJson(mapOf("apkUrl" to "\"$url\""))).apkUrl)
        }
        assertEquals(
            "https://github.com:443/path/app.apk",
            UpdateManifest.parse(manifestJson(mapOf("apkUrl" to "\"https://github.com:443/path/app.apk\""))).apkUrl,
        )
    }

    @Test
    fun rejectsUnsupportedOrMalformedSchemaVersion() {
        assertError(UpdateManifestError.UNSUPPORTED_SCHEMA_VERSION, manifestJson(mapOf("schemaVersion" to "2")))
        assertError(UpdateManifestError.UNSUPPORTED_SCHEMA_VERSION, manifestJson(mapOf("schemaVersion" to "0")))
        assertError(UpdateManifestError.UNSUPPORTED_SCHEMA_VERSION, manifestJson(mapOf("schemaVersion" to "-1")))
        assertError(UpdateManifestError.UNSUPPORTED_SCHEMA_VERSION, manifestJson(mapOf("schemaVersion" to "99999999999999999999")))
        assertError(UpdateManifestError.INVALID_JSON, manifestJson(remove = setOf("schemaVersion")))
        assertError(UpdateManifestError.INVALID_JSON, manifestJson(mapOf("schemaVersion" to "\"1\"")))
        assertError(UpdateManifestError.INVALID_JSON, manifestJson(mapOf("schemaVersion" to "1.0")))
    }

    @Test
    fun rejectsWrongPackageId() {
        assertError(UpdateManifestError.INVALID_PACKAGE_ID, manifestJson(mapOf("packageId" to "\"com.evil.dshcarry\"")))
        assertError(UpdateManifestError.INVALID_PACKAGE_ID, manifestJson(mapOf("packageId" to "\"com.winlin926.dshcarry.debug\"")))
        assertError(UpdateManifestError.INVALID_PACKAGE_ID, manifestJson(mapOf("packageId" to "\"COM.WINLIN926.DSHCARRY\"")))
        assertError(UpdateManifestError.INVALID_PACKAGE_ID, manifestJson(remove = setOf("packageId")))
        assertError(UpdateManifestError.INVALID_PACKAGE_ID, manifestJson(mapOf("packageId" to "123")))
    }

    @Test
    fun rejectsNonPositiveOrInvalidVersionCode() {
        for (value in listOf("0", "-1", "-10203", "1.5", "1e3", "\"10203\"", "2147483648", "999999999999999999999999")) {
            assertError(UpdateManifestError.INVALID_VERSION_CODE, manifestJson(mapOf("versionCode" to value)))
        }
        assertError(UpdateManifestError.INVALID_VERSION_CODE, manifestJson(remove = setOf("versionCode")))
        assertEquals(1, UpdateManifest.parse(manifestJson(mapOf("versionCode" to "1"))).versionCode)
        assertEquals(Int.MAX_VALUE, UpdateManifest.parse(manifestJson(mapOf("versionCode" to "2147483647"))).versionCode)
    }

    @Test
    fun rejectsInvalidVersionName() {
        for (value in listOf("\"\"", "\"   \"", "\"1.2.3/../../x\"", "\"1.2.3 beta\"", "\"v1.2.3\"", "\"$longVersionName\"", "123", "null")) {
            assertError(UpdateManifestError.INVALID_VERSION_NAME, manifestJson(mapOf("versionName" to value)))
        }
        assertError(UpdateManifestError.INVALID_VERSION_NAME, manifestJson(remove = setOf("versionName")))
    }

    @Test
    fun rejectsUnreasonableMinSdk() {
        for (value in listOf("0", "-1", "1", "25", "101", "1000", "26.0", "\"26\"")) {
            assertError(UpdateManifestError.INVALID_MIN_SDK, manifestJson(mapOf("minSdk" to value)))
        }
        assertError(UpdateManifestError.INVALID_MIN_SDK, manifestJson(remove = setOf("minSdk")))
        assertEquals(26, UpdateManifest.parse(manifestJson(mapOf("minSdk" to "26"))).minSdk)
        assertEquals(100, UpdateManifest.parse(manifestJson(mapOf("minSdk" to "100"))).minSdk)
    }

    @Test
    fun rejectsMalformedHashes() {
        val badHashes = listOf(
            "\"\"",
            "\"abc\"",
            "\"$sha63\"",
            "\"$sha65\"",
            "\"$nonHex64\"",
            "\"$shaColoned\"",
            "\"$shaSpace\"",
            "\"$shaPrefixed\"",
            "123",
            "null",
        )
        for (value in badHashes) {
            assertError(UpdateManifestError.INVALID_SHA256, manifestJson(mapOf("sha256" to value)))
            assertError(UpdateManifestError.INVALID_SIGNER_SHA256, manifestJson(mapOf("signerSha256" to value)))
        }
        assertError(UpdateManifestError.INVALID_SHA256, manifestJson(remove = setOf("sha256")))
        assertError(UpdateManifestError.INVALID_SIGNER_SHA256, manifestJson(remove = setOf("signerSha256")))
    }

    @Test
    fun rejectsUnsafeApkUrls() {
        val badUrls = listOf(
            "http://github.com/winlin926/dsh-carry/releases/download/v1/app.apk",
            "HTTP://github.com/app.apk",
            "https://evil.com/app.apk",
            "https://github.com.evil.com/app.apk",
            "https://evilgithub.com/app.apk",
            "https://uploads.github.com/app.apk",
            "https://gist.github.com/app.apk",
            "https://GITHUB.COM/app.apk",
            "https://GitHub.com/app.apk",
            "https://github.com@evil.com/app.apk",
            "https://user:pass@github.com/app.apk",
            "https://user@github.com/app.apk",
            "https://github.com:8443/app.apk",
            "https://github.com:444/app.apk",
            "https://github.com:/app.apk",
            "https://github.com:0/app.apk",
            "https://github.com:443@evil.com/app.apk",
            "https://github.com./app.apk",
            "https://github.com\\\\@evil.com/app.apk",
            "https://github.com/app.apk with space",
            "//github.com/app.apk",
            "/app.apk",
            "javascript:alert(1)",
            "file:///data/local/tmp/app.apk",
            "ftp://github.com/app.apk",
        )
        for (value in badUrls) {
            assertError(UpdateManifestError.INVALID_APK_URL, manifestJson(mapOf("apkUrl" to "\"$value\"")))
        }
        assertError(UpdateManifestError.INVALID_APK_URL, manifestJson(mapOf("apkUrl" to "\"\"")))
        assertError(UpdateManifestError.INVALID_APK_URL, manifestJson(mapOf("apkUrl" to "null")))
        assertError(UpdateManifestError.INVALID_APK_URL, manifestJson(mapOf("apkUrl" to "123")))
        assertError(UpdateManifestError.INVALID_APK_URL, manifestJson(remove = setOf("apkUrl")))
    }

    @Test
    fun rejectsSizeOutsideOneByteTo160MiB() {
        for (value in listOf("0", "-1", "-100", "167772161", "999999999999", "1.5", "1e6", "\"123\"", "null")) {
            assertError(UpdateManifestError.INVALID_SIZE, manifestJson(mapOf("size" to value)))
        }
        assertError(UpdateManifestError.INVALID_SIZE, manifestJson(remove = setOf("size")))
        assertEquals(167772160L, UpdateManifest.parse(manifestJson(mapOf("size" to "167772160"))).size)
    }

    @Test
    fun rejectsMissingOrInvalidNotes() {
        val limit = "测".repeat(20_000)
        val valid = """{"zh":"$limit","en":"OK"}"""
        assertEquals(limit, UpdateManifest.parse(manifestJson(mapOf("notes" to valid))).notes.zh)
        val tooLong = """{"zh":"${limit}测","en":"OK"}"""
        assertError(UpdateManifestError.INVALID_NOTES, manifestJson(mapOf("notes" to tooLong)))
        val badNotes = listOf(
            "null",
            "\"text\"",
            "[]",
            "{}",
            "{\"zh\":\"只有中文\"}",
            "{\"en\":\"English only\"}",
            "{\"zh\":\"\",\"en\":\"English\"}",
            "{\"zh\":\"中文\",\"en\":\"\"}",
            "{\"zh\":\"   \",\"en\":\"English\"}",
            "{\"zh\":\"中文\",\"en\":\"  \\n \"}",
            "{\"zh\":1,\"en\":\"English\"}",
            "{\"zh\":\"中文\",\"en\":null}",
            "{\"zh\":[\"中文\"],\"en\":\"English\"}",
        )
        for (value in badNotes) {
            assertError(UpdateManifestError.INVALID_NOTES, manifestJson(mapOf("notes" to value)))
        }
        assertError(UpdateManifestError.INVALID_NOTES, manifestJson(remove = setOf("notes")))
    }

    @Test
    fun rejectsInvalidPublishedAt() {
        for (value in listOf(
            "\"\"",
            "\"not-a-date\"",
            "\"2026-01-01\"",
            "\"2026-01-01 00:00:00\"",
            "\"2026-13-01T00:00:00Z\"",
            "\"2026-01-01T25:00:00Z\"",
            "\"2026-01-01T00:00:00\"",
            "1234567890",
            "null",
        )) {
            assertError(UpdateManifestError.INVALID_PUBLISHED_AT, manifestJson(mapOf("publishedAt" to value)))
        }
        assertError(UpdateManifestError.INVALID_PUBLISHED_AT, manifestJson(remove = setOf("publishedAt")))
        assertEquals(
            "2026-01-01T00:00:00Z",
            UpdateManifest.parse(manifestJson(mapOf("publishedAt" to "\"2026-01-01T00:00:00Z\""))).publishedAt,
        )
        assertEquals(
            "2026-01-01T08:00:00+08:00",
            UpdateManifest.parse(manifestJson(mapOf("publishedAt" to "\"2026-01-01T08:00:00+08:00\""))).publishedAt,
        )
    }

    @Test
    fun rejectsNonStrictJson() {
        assertError(UpdateManifestError.INVALID_JSON, "")
        assertError(UpdateManifestError.INVALID_JSON, "[]")
        assertError(UpdateManifestError.INVALID_JSON, "null")
        assertError(UpdateManifestError.INVALID_JSON, "\"text\"")
        assertError(UpdateManifestError.INVALID_JSON, manifestJson() + " {}")
        assertError(UpdateManifestError.INVALID_JSON, manifestJson().dropLast(1) + ",}")
        assertError(UpdateManifestError.INVALID_JSON, manifestJson().replace("{", "{// comment\n"))
        assertError(UpdateManifestError.INVALID_JSON, manifestJson().replace("\"versionCode\":10203", "\"versionCode\":10203,\"versionCode\":10203"))
        assertError(UpdateManifestError.INVALID_JSON, manifestJson().replace("\"minSdk\":26", "\"minSdk\":026"))
        assertError(UpdateManifestError.INVALID_JSON, manifestJson().replace("\"minSdk\":26", "'minSdk':26"))
        assertError(UpdateManifestError.INVALID_JSON, "{\"schemaVersion\":NaN}")
        assertError(UpdateManifestError.INVALID_JSON, manifestJson().replace("中文说明", "中文\n说明"))
        assertError(UpdateManifestError.INVALID_JSON, " ".repeat(UpdateManifest.MAX_DOCUMENT_CHARS + 1))
        assertError(UpdateManifestError.INVALID_JSON, "{\"a\":" + "[".repeat(40) + "]".repeat(40) + "}")
    }

    @Test
    fun ignoresUnknownExtraFieldsForForwardCompatibility() {
        val manifest = UpdateManifest.parse(manifestJson(overrides = mapOf("futureField" to "{\"x\":1}")))
        assertEquals("1.2.3", manifest.versionName)
        val withExtraNote = UpdateManifest.parse(
            manifestJson(mapOf("notes" to "{\"zh\":\"中文\",\"en\":\"English\",\"ja\":\"日本語\"}")),
        )
        assertEquals("中文", withExtraNote.notes.zh)
    }

    @Test
    fun urlPolicyBlocksRedirectDowngradesAndForeignHosts() {
        assertTrue(UpdateUrlPolicy.isAllowedHttpsUrl("https://github.com/winlin926/dsh-carry/releases/latest/download/android-update.json"))
        assertTrue(UpdateUrlPolicy.isAllowedHttpsUrl("https://release-assets.githubusercontent.com/github-production-release-asset/123?sig=abc"))
        assertFalse(UpdateUrlPolicy.isAllowedHttpsUrl("http://github.com/app.apk"))
        assertFalse(UpdateUrlPolicy.isAllowedHttpsUrl("https://github.com:8443/app.apk"))
        assertFalse(UpdateUrlPolicy.isAllowedHttpsUrl("https://user@github.com/app.apk"))
        assertFalse(UpdateUrlPolicy.isAllowedHttpsUrl("https://cdn.jsdelivr.net.evil.com/app.apk"))
        assertNull(UpdateUrlPolicy.resolveRedirect("https://github.com/a/b", "http://github.com/a/c"))
        assertNull(UpdateUrlPolicy.resolveRedirect("https://github.com/a/b", "https://evil.com/a"))
        assertNull(UpdateUrlPolicy.resolveRedirect("https://github.com/a/b", "https://github.com:8443/a"))
        assertNull(UpdateUrlPolicy.resolveRedirect("https://github.com/a/b", "//evil.com/a"))
        assertEquals(
            "https://github.com/winlin926/dsh-carry/releases/download/v1/app.apk",
            UpdateUrlPolicy.resolveRedirect("https://github.com/a/b", "/winlin926/dsh-carry/releases/download/v1/app.apk"),
        )
        assertTrue(
            UpdateUrlPolicy.isAllowedHttpsUrl(
                UpdateUrlPolicy.resolveRedirect("https://github.com/a/b", "/winlin926/app.apk") ?: "",
            ),
        )
    }

    @Test
    fun normalizesSha256CaseInsensitively() {
        assertEquals(sha, UpdateManifest.normalizeSha256(sha.uppercase()))
        assertEquals(sha, UpdateManifest.normalizeSha256(sha))
        assertNull(UpdateManifest.normalizeSha256("abc"))
        assertNull(UpdateManifest.normalizeSha256(shaColoned))
    }

    @Test fun sharedManifestContract() {
        val source = requireNotNull(javaClass.getResourceAsStream("/android-manifest-cases.json"))
        val cases = JSONArray(source.bufferedReader().use { it.readText() })
        for (index in 0 until cases.length()) {
            val case = cases.getJSONObject(index)
            val manifest = JSONObject(manifestJson())
            val field = case.getString("field")
            val target = if (field.startsWith("notes.")) manifest.getJSONObject("notes") else manifest
            val key = field.substringAfterLast('.')
            val value = case.get("value")
            if (case.isNull("value")) target.remove(key)
            else target.put(key, if (value is String) value.repeat(case.optInt("repeat", 1)) else value)
            val valid = try {
                UpdateManifest.parse(manifest.toString())
                true
            } catch (_: UpdateManifestException) {
                false
            }
            assertEquals("case $index, $field", case.getBoolean("valid"), valid)
        }
    }
}
