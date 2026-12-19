package com.winlin926.dshcarry.update

import java.net.URI
import java.net.URISyntaxException
import java.time.Instant
import java.time.OffsetDateTime
import java.time.format.DateTimeParseException
import java.util.Locale

/** Error codes for manifest validation, suitable for mapping to localized UI messages. */
enum class UpdateManifestError {
    INVALID_JSON,
    UNSUPPORTED_SCHEMA_VERSION,
    INVALID_PACKAGE_ID,
    INVALID_VERSION_CODE,
    INVALID_VERSION_NAME,
    INVALID_MIN_SDK,
    INVALID_APK_URL,
    INVALID_SIZE,
    INVALID_SHA256,
    INVALID_SIGNER_SHA256,
    INVALID_NOTES,
    INVALID_PUBLISHED_AT,
}

class UpdateManifestException(
    val code: UpdateManifestError,
    message: String,
) : Exception(message)

/** Strict HTTPS allowlist shared by manifest validation, update checks and APK downloads. */
object UpdateUrlPolicy {
    val ALLOWED_HOSTS: Set<String> = setOf(
        "github.com",
        "api.github.com",
        "objects.githubusercontent.com",
        "release-assets.githubusercontent.com",
        "raw.githubusercontent.com",
        "cdn.jsdelivr.net",
    )

    const val MAX_URL_LENGTH = 4096

    /**
     * Accepts only absolute lowercase https URLs on an exact allowlisted host, without userinfo,
     * on the default port 443. No suffix/subdomain matching and no cleartext fallback.
     */
    fun isAllowedHttpsUrl(raw: String): Boolean {
        if (raw.isEmpty() || raw.length > MAX_URL_LENGTH) return false
        if (raw.any { it.isWhitespace() || it.isISOControl() }) return false
        val uri = try {
            URI(raw)
        } catch (_: URISyntaxException) {
            return false
        }
        if (uri.scheme != "https") return false
        if (uri.rawUserInfo != null) return false
        val host = uri.host ?: return false
        if (host !in ALLOWED_HOSTS) return false
        val port = uri.port
        if (port != -1 && port != 443) return false
        val authority = uri.rawAuthority ?: return false
        if (authority.endsWith(":")) return false
        return true
    }

    /**
     * Resolves a Location header against the current URL and returns it only when the target is an
     * allowlisted HTTPS URL; returns null for malformed, downgraded, foreign or non-443 redirects.
     */
    fun resolveRedirect(currentUrl: String, location: String): String? {
        if (location.isEmpty() || location.length > MAX_URL_LENGTH) return null
        if (location.any { it.isWhitespace() || it.isISOControl() }) return null
        return try {
            val resolved = URI(currentUrl).resolve(location)
            if (!resolved.isAbsolute) return null
            val next = resolved.toString()
            if (isAllowedHttpsUrl(next)) next else null
        } catch (_: Exception) {
            null
        }
    }
}

/**
 * Schema v1 of the signed-release update manifest published as android-update.json.
 * Pure JVM: parsing uses a small strict JSON reader so local unit tests do not need org.json.
 */
data class UpdateManifest(
    val schemaVersion: Int,
    val packageId: String,
    val versionCode: Int,
    val versionName: String,
    val minSdk: Int,
    val apkUrl: String,
    val size: Long,
    val sha256: String,
    val signerSha256: String,
    val publishedAt: String,
    val notes: Notes,
) {
    data class Notes(val zh: String, val en: String)

    companion object {
        const val SCHEMA_VERSION = 1
        const val PACKAGE_ID = "com.winlin926.dshcarry"
        const val MIN_SUPPORTED_SDK = 26
        const val MAX_SUPPORTED_SDK = 100
        const val MAX_APK_BYTES = 64L * 1024L * 1024L
        const val MAX_DOCUMENT_CHARS = 256 * 1024
        const val MAX_NOTES_CHARS = 20_000

        private val VERSION_NAME_REGEX = Regex("^[0-9][0-9A-Za-z.+-]{0,63}$")
        private val HEX_64_REGEX = Regex("^[0-9a-fA-F]{64}$")
        private val INTEGER_REGEX = Regex("^-?(0|[1-9][0-9]*)$")

        /** Returns 64 lowercase hex characters, or null when the input is not exactly 64 hex digits. */
        fun normalizeSha256(raw: String): String? =
            if (HEX_64_REGEX.matches(raw)) raw.lowercase(Locale.ROOT) else null

        /**
         * Parses and validates an update manifest.
         * @throws UpdateManifestException with a stable [UpdateManifestError] code.
         */
        fun parse(
            json: String,
            expectedPackageId: String = PACKAGE_ID,
            maxApkBytes: Long = MAX_APK_BYTES,
        ): UpdateManifest {
            val root = try {
                StrictJson.parse(json)
            } catch (e: JsonSyntaxException) {
                throw UpdateManifestException(UpdateManifestError.INVALID_JSON, e.message ?: "Invalid JSON")
            }
            if (root !is JsonValue.Obj) {
                throw UpdateManifestException(UpdateManifestError.INVALID_JSON, "Manifest root must be a JSON object")
            }
            val fields = root.fields
            val schemaRaw = (fields["schemaVersion"] as? JsonValue.Num)?.raw
                ?: throw UpdateManifestException(UpdateManifestError.INVALID_JSON, "Missing or non-numeric field: schemaVersion")
            if (!INTEGER_REGEX.matches(schemaRaw)) {
                throw UpdateManifestException(UpdateManifestError.INVALID_JSON, "Field schemaVersion must be an integer")
            }
            val schemaVersionLong = schemaRaw.toLongOrNull()
            if (schemaVersionLong != SCHEMA_VERSION.toLong()) {
                throw UpdateManifestException(
                    UpdateManifestError.UNSUPPORTED_SCHEMA_VERSION,
                    "Unsupported schemaVersion: $schemaRaw",
                )
            }
            val packageId = requireString(fields, "packageId", UpdateManifestError.INVALID_PACKAGE_ID)
            if (packageId != expectedPackageId) {
                throw UpdateManifestException(UpdateManifestError.INVALID_PACKAGE_ID, "Unexpected packageId: $packageId")
            }
            val versionCodeLong = requireLong(fields, "versionCode", UpdateManifestError.INVALID_VERSION_CODE)
            if (versionCodeLong <= 0L || versionCodeLong > Int.MAX_VALUE.toLong()) {
                throw UpdateManifestException(UpdateManifestError.INVALID_VERSION_CODE, "versionCode must be positive")
            }
            val versionName = requireString(fields, "versionName", UpdateManifestError.INVALID_VERSION_NAME)
            if (!VERSION_NAME_REGEX.matches(versionName)) {
                throw UpdateManifestException(UpdateManifestError.INVALID_VERSION_NAME, "Invalid versionName")
            }
            val minSdkLong = requireLong(fields, "minSdk", UpdateManifestError.INVALID_MIN_SDK)
            if (minSdkLong < MIN_SUPPORTED_SDK.toLong() || minSdkLong > MAX_SUPPORTED_SDK.toLong()) {
                throw UpdateManifestException(UpdateManifestError.INVALID_MIN_SDK, "Unsupported minSdk: $minSdkLong")
            }
            val apkUrl = requireString(fields, "apkUrl", UpdateManifestError.INVALID_APK_URL)
            if (!UpdateUrlPolicy.isAllowedHttpsUrl(apkUrl)) {
                throw UpdateManifestException(UpdateManifestError.INVALID_APK_URL, "apkUrl is not an allowlisted HTTPS URL")
            }
            val size = requireLong(fields, "size", UpdateManifestError.INVALID_SIZE)
            if (size < 1L || size > maxApkBytes) {
                throw UpdateManifestException(UpdateManifestError.INVALID_SIZE, "APK size is out of range: $size")
            }
            val sha256Raw = requireString(fields, "sha256", UpdateManifestError.INVALID_SHA256)
            val sha256 = normalizeSha256(sha256Raw)
                ?: throw UpdateManifestException(UpdateManifestError.INVALID_SHA256, "sha256 must be 64 hex characters")
            val signerRaw = requireString(fields, "signerSha256", UpdateManifestError.INVALID_SIGNER_SHA256)
            val signerSha256 = normalizeSha256(signerRaw)
                ?: throw UpdateManifestException(
                    UpdateManifestError.INVALID_SIGNER_SHA256,
                    "signerSha256 must be 64 hex characters",
                )
            val publishedAt = requireString(fields, "publishedAt", UpdateManifestError.INVALID_PUBLISHED_AT)
            if (!isValidIsoTimestamp(publishedAt)) {
                throw UpdateManifestException(UpdateManifestError.INVALID_PUBLISHED_AT, "publishedAt must be ISO 8601")
            }
            val notesObj = fields["notes"] as? JsonValue.Obj
                ?: throw UpdateManifestException(UpdateManifestError.INVALID_NOTES, "notes must be an object with zh and en")
            val zh = (notesObj.fields["zh"] as? JsonValue.Str)?.value
            val en = (notesObj.fields["en"] as? JsonValue.Str)?.value
            if (zh == null || en == null || zh.isBlank() || en.isBlank()) {
                throw UpdateManifestException(UpdateManifestError.INVALID_NOTES, "notes.zh and notes.en must be non-empty strings")
            }
            if (zh.length > MAX_NOTES_CHARS || en.length > MAX_NOTES_CHARS) {
                throw UpdateManifestException(UpdateManifestError.INVALID_NOTES, "notes are too long")
            }
            return UpdateManifest(
                schemaVersion = SCHEMA_VERSION,
                packageId = packageId,
                versionCode = versionCodeLong.toInt(),
                versionName = versionName,
                minSdk = minSdkLong.toInt(),
                apkUrl = apkUrl,
                size = size,
                sha256 = sha256,
                signerSha256 = signerSha256,
                publishedAt = publishedAt,
                notes = Notes(zh = zh, en = en),
            )
        }

        private fun requireLong(fields: Map<String, JsonValue>, name: String, code: UpdateManifestError): Long {
            val raw = (fields[name] as? JsonValue.Num)?.raw
                ?: throw UpdateManifestException(code, "Missing or non-numeric field: $name")
            if (!INTEGER_REGEX.matches(raw)) {
                throw UpdateManifestException(code, "Field $name must be an integer")
            }
            return raw.toLongOrNull() ?: throw UpdateManifestException(code, "Field $name is out of range")
        }

        private fun requireString(fields: Map<String, JsonValue>, name: String, code: UpdateManifestError): String =
            (fields[name] as? JsonValue.Str)?.value
                ?: throw UpdateManifestException(code, "Missing or non-string field: $name")

        private fun isValidIsoTimestamp(raw: String): Boolean {
            if (raw.isEmpty() || raw.length > 64) return false
            if (raw.any { it.isWhitespace() || it.isISOControl() }) return false
            return try {
                if (raw.endsWith("Z")) Instant.parse(raw) else OffsetDateTime.parse(raw).toInstant()
                true
            } catch (_: DateTimeParseException) {
                false
            }
        }
    }
}

internal sealed class JsonValue {
    data class Obj(val fields: Map<String, JsonValue>) : JsonValue()
    data class Arr(val items: List<JsonValue>) : JsonValue()
    data class Str(val value: String) : JsonValue()
    data class Num(val raw: String) : JsonValue()
    data class Bool(val value: Boolean) : JsonValue()
    object Null : JsonValue()
}

internal class JsonSyntaxException(message: String) : Exception(message)

/** Minimal strict RFC 8259 reader: no comments, no trailing commas, no duplicate keys, bounded depth. */
internal object StrictJson {
    private const val MAX_DEPTH = 16

    fun parse(text: String): JsonValue {
        if (text.length > UpdateManifest.MAX_DOCUMENT_CHARS) throw JsonSyntaxException("JSON document is too large")
        return Parser(text).parseDocument()
    }

    private class Parser(private val text: String) {
        private var pos = 0
        private var depth = 0

        fun parseDocument(): JsonValue {
            skipWhitespace()
            if (pos >= text.length) fail("Empty JSON document")
            val value = parseValue()
            skipWhitespace()
            if (pos != text.length) fail("Unexpected trailing content")
            return value
        }

        private fun parseValue(): JsonValue {
            if (pos >= text.length) fail("Unexpected end of JSON input")
            return when (val c = text[pos]) {
                '{' -> parseObject()
                '[' -> parseArray()
                '"' -> JsonValue.Str(parseString())
                't' -> {
                    expectLiteral("true")
                    JsonValue.Bool(true)
                }
                'f' -> {
                    expectLiteral("false")
                    JsonValue.Bool(false)
                }
                'n' -> {
                    expectLiteral("null")
                    JsonValue.Null
                }
                else -> if (c == '-' || c in '0'..'9') parseNumber() else fail("Unexpected character '$c'")
            }
        }

        private fun parseObject(): JsonValue.Obj {
            enter()
            pos++
            skipWhitespace()
            val fields = LinkedHashMap<String, JsonValue>()
            if (peek() == '}') {
                pos++
                leave()
                return JsonValue.Obj(fields)
            }
            while (true) {
                skipWhitespace()
                if (peek() != '"') fail("Expected object key")
                val key = parseString()
                if (fields.containsKey(key)) fail("Duplicate object key: $key")
                skipWhitespace()
                if (peek() != ':') fail("Expected ':' after object key")
                pos++
                skipWhitespace()
                fields[key] = parseValue()
                skipWhitespace()
                when (peek()) {
                    ',' -> {
                        pos++
                        skipWhitespace()
                        if (peek() == '}') fail("Trailing comma in object")
                    }
                    '}' -> {
                        pos++
                        leave()
                        return JsonValue.Obj(fields)
                    }
                    else -> fail("Expected ',' or '}'")
                }
            }
        }

        private fun parseArray(): JsonValue.Arr {
            enter()
            pos++
            skipWhitespace()
            val items = ArrayList<JsonValue>()
            if (peek() == ']') {
                pos++
                leave()
                return JsonValue.Arr(items)
            }
            while (true) {
                skipWhitespace()
                items.add(parseValue())
                skipWhitespace()
                when (peek()) {
                    ',' -> {
                        pos++
                        skipWhitespace()
                        if (peek() == ']') fail("Trailing comma in array")
                    }
                    ']' -> {
                        pos++
                        leave()
                        return JsonValue.Arr(items)
                    }
                    else -> fail("Expected ',' or ']'")
                }
            }
        }

        private fun parseString(): String {
            pos++
            val out = StringBuilder()
            while (true) {
                if (pos >= text.length) fail("Unterminated string")
                val c = text[pos++]
                when {
                    c == '"' -> return out.toString()
                    c == '\\' -> {
                        if (pos >= text.length) fail("Unterminated escape sequence")
                        when (text[pos++]) {
                            '"' -> out.append('"')
                            '\\' -> out.append('\\')
                            '/' -> out.append('/')
                            'b' -> out.append('\b')
                            'f' -> out.append('\u000C')
                            'n' -> out.append('\n')
                            'r' -> out.append('\r')
                            't' -> out.append('\t')
                            'u' -> {
                                if (pos + 4 > text.length) fail("Incomplete unicode escape")
                                var code = 0
                                for (i in 0 until 4) {
                                    val value = when (val digit = text[pos + i]) {
                                        in '0'..'9' -> digit - '0'
                                        in 'a'..'f' -> digit - 'a' + 10
                                        in 'A'..'F' -> digit - 'A' + 10
                                        else -> fail("Invalid unicode escape")
                                    }
                                    code = code * 16 + value
                                }
                                pos += 4
                                out.append(code.toChar())
                            }
                            else -> fail("Invalid escape sequence")
                        }
                    }
                    c < ' ' -> fail("Unescaped control character in string")
                    else -> out.append(c)
                }
            }
        }

        private fun parseNumber(): JsonValue.Num {
            val start = pos
            if (peek() == '-') pos++
            if (pos >= text.length) fail("Invalid number")
            when {
                text[pos] == '0' -> {
                    pos++
                    if (pos < text.length && text[pos] in '0'..'9') fail("Leading zeros are not allowed")
                }
                text[pos] in '1'..'9' -> {
                    pos++
                    while (pos < text.length && text[pos] in '0'..'9') pos++
                }
                else -> fail("Invalid number")
            }
            if (pos < text.length && text[pos] == '.') {
                pos++
                if (pos >= text.length || text[pos] !in '0'..'9') fail("Invalid number fraction")
                while (pos < text.length && text[pos] in '0'..'9') pos++
            }
            if (pos < text.length && (text[pos] == 'e' || text[pos] == 'E')) {
                pos++
                if (pos < text.length && (text[pos] == '+' || text[pos] == '-')) pos++
                if (pos >= text.length || text[pos] !in '0'..'9') fail("Invalid number exponent")
                while (pos < text.length && text[pos] in '0'..'9') pos++
            }
            return JsonValue.Num(text.substring(start, pos))
        }

        private fun expectLiteral(literal: String) {
            if (!text.startsWith(literal, pos)) fail("Invalid literal")
            pos += literal.length
        }

        private fun skipWhitespace() {
            while (pos < text.length) {
                val c = text[pos]
                if (c == ' ' || c == '\t' || c == '\n' || c == '\r') pos++ else break
            }
        }

        private fun enter() {
            depth++
            if (depth > MAX_DEPTH) fail("JSON nesting is too deep")
        }

        private fun leave() {
            depth--
        }

        private fun peek(): Char {
            if (pos >= text.length) fail("Unexpected end of JSON input")
            return text[pos]
        }

        private fun fail(message: String): Nothing = throw JsonSyntaxException("$message at offset $pos")
    }
}
