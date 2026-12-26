package com.winlin926.dshcarry.update

import android.content.Context
import com.winlin926.dshcarry.data.HostStore
import com.winlin926.dshcarry.engine.GeckoRuntimeHolder
import com.winlin926.dshcarry.engine.LaunchTiming
import com.winlin926.dshcarry.net.HttpProbeCall
import com.winlin926.dshcarry.net.RouteAccess
import com.winlin926.dshcarry.model.effectiveRoutes
import com.winlin926.dshcarry.net.HostUrlPolicy
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URI
import java.net.URISyntaxException
import java.net.URL
import java.nio.charset.StandardCharsets
import java.util.Locale

/**
 * Paired-host update assistant:
 * 1. Fetches `android-update.json` via the paired computer's `androidAppInfo` action when direct
 *    GitHub access from the phone fails (e.g. phone has no proxy while the computer does).
 * 2. Requests a single-use LAN relay URL via `androidAppPrepareLan` (`/rc/app-download/<43-char-token>`)
 *    so in-app upgrades download over local Wi-Fi at LAN speed.
 *
 * Security: every manifest still goes through [UpdateManifest.parse], every LAN download URL must
 * match the exact paired LAN origin and 43-char token pattern, and [ApkUpdateInstaller] still
 * verifies versionCode, byte size, SHA-256, and signing certificate against the installed APK.
 * Never logs cookies, URLs, tokens, or response bodies.
 */
object HostUpdateRelay {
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
        for (origin in candidateUpdateOrigins(appContext, preferredOrigin)) {
            val cookie = runCatching { GeckoRuntimeHolder.getCookieHeader(origin) }.getOrNull() ?: continue
            if (cookie.isBlank()) continue
            val manifest = fetchManifestFromHost(origin, cookie)
            if (manifest != null) return manifest
        }
        return null
    }

    internal fun prepareLanApkDownload(
        appContext: Context,
        transfer: UpdateTransfer,
        onPreparing: () -> Unit,
    ): Pair<String, String>? {
        for (origin in candidateUpdateOrigins(appContext, transfer.origin, transfer)) {
            if (transfer.cancelled) break
            val host = runCatching { URI(origin).host }.getOrNull() ?: continue
            if (!HostUrlPolicy.isPrivateOrLoopbackHost(host)) continue
            val cookie = runCatching { GeckoRuntimeHolder.getCookieHeader(origin) }.getOrNull() ?: continue
            if (cookie.isBlank()) continue
            onPreparing()
            val lanUrl = prepareLanApkUrl(origin, cookie, transfer.manifest, transfer)
            if (lanUrl != null) return origin to lanUrl
        }
        return null
    }

    private const val MANAGE_PATH = "/api/dsh-remote-connect/manage"
    private const val INFO_TIMEOUT_MS = 10_000
    private const val PREPARE_TIMEOUT_MS = 125_000
    private const val MAX_RESPONSE_BYTES = 256 * 1024
    private const val USER_AGENT = "dsh-carry-android"

    private val LAN_DOWNLOAD_PATH_REGEX = Regex("^/rc/app-download/[A-Za-z0-9_-]{43}$")

    /**
     * Validates a LAN APK download URL returned by `androidAppPrepareLan`:
     * - [expectedLanOrigin] must be a normalized private/loopback origin.
     * - [rawUrl] must be absolute, same-origin with [expectedLanOrigin], without userinfo/query/fragment,
     *   and with an exact `/rc/app-download/<43-char-token>` path.
     */
    fun validateLanDownloadUrl(rawUrl: String?, expectedLanOrigin: String?): String? {
        val origin = HostUrlPolicy.normalizeHostOrigin(expectedLanOrigin ?: return null) ?: return null
        val originUri = try {
            URI(origin)
        } catch (_: URISyntaxException) {
            return null
        }
        val originHost = originUri.host ?: return null
        if (!HostUrlPolicy.isPrivateOrLoopbackHost(originHost)) return null

        val candidate = rawUrl?.trim() ?: return null
        if (candidate.isEmpty() || candidate.length > UpdateUrlPolicy.MAX_URL_LENGTH) return null
        if (candidate.any { it.isWhitespace() || it.isISOControl() }) return null
        val uri = try {
            URI(candidate)
        } catch (_: URISyntaxException) {
            return null
        }
        if (!uri.isAbsolute) return null
        val scheme = uri.scheme?.lowercase(Locale.ROOT) ?: return null
        if (scheme != originUri.scheme?.lowercase(Locale.ROOT)) return null
        if (uri.rawUserInfo != null || uri.rawQuery != null || uri.rawFragment != null) return null
        val host = uri.host?.lowercase(Locale.ROOT) ?: return null
        if (host != originHost.lowercase(Locale.ROOT)) return null
        val effectiveOriginPort = if (originUri.port != -1) originUri.port else defaultPort(scheme)
        val effectiveTargetPort = if (uri.port != -1) uri.port else defaultPort(scheme)
        if (effectiveOriginPort != effectiveTargetPort) return null
        val path = uri.rawPath ?: return null
        if (!LAN_DOWNLOAD_PATH_REGEX.matches(path)) return null
        return "$origin$path"
    }

    /**
     * Parses a `manage` `androidAppInfo` JSON response and validates its embedded manifest with
     * [UpdateManifest.parse]. Returns null if not available or invalid.
     */
    fun parseHostAppInfoManifest(responseJson: String): UpdateManifest? {
        val root = try {
            StrictJson.parse(responseJson)
        } catch (_: JsonSyntaxException) {
            return null
        } as? JsonValue.Obj ?: return null
        val ok = (root.fields["ok"] as? JsonValue.Bool)?.value == true
        val status = (root.fields["status"] as? JsonValue.Str)?.value
        if (!ok || status != "available") return null
        val manifestObj = root.fields["manifest"] as? JsonValue.Obj ?: return null
        val reserialized = serializeJsonValue(manifestObj)
        return try {
            UpdateManifest.parse(reserialized)
        } catch (_: UpdateManifestException) {
            null
        }
    }

    /**
     * Parses a `manage` `androidAppPrepareLan` JSON response and returns the validated LAN APK URL
     * only when `size`, `sha256`, `versionCode`, and same-origin token path all match [expected].
     */
    fun parseLanPrepareResponse(
        responseJson: String,
        expectedLanOrigin: String,
        expected: UpdateManifest,
    ): String? {
        val root = try {
            StrictJson.parse(responseJson)
        } catch (_: JsonSyntaxException) {
            return null
        } as? JsonValue.Obj ?: return null
        if ((root.fields["ok"] as? JsonValue.Bool)?.value != true) return null
        val rawUrl = (root.fields["url"] as? JsonValue.Str)?.value ?: return null
        val size = (root.fields["size"] as? JsonValue.Num)?.raw?.toLongOrNull() ?: return null
        val versionCode = (root.fields["versionCode"] as? JsonValue.Num)?.raw?.toIntOrNull() ?: return null
        val sha256 = (root.fields["sha256"] as? JsonValue.Str)?.value?.let { UpdateManifest.normalizeSha256(it) }
            ?: return null
        if (size != expected.size || versionCode != expected.versionCode || sha256 != expected.sha256) {
            return null
        }
        return validateLanDownloadUrl(rawUrl, expectedLanOrigin)
    }

    /**
     * Queries a paired host's `androidAppInfo` endpoint using its session cookie.
     * Returns a validated [UpdateManifest], or null on any error/auth failure.
     */
    fun fetchManifestFromHost(rawOrigin: String, cookieHeader: String): UpdateManifest? {
        val origin = HostUrlPolicy.normalizeHostOrigin(rawOrigin) ?: return null
        if (cookieHeader.isBlank()) return null
        val body = postManage(origin, cookieHeader, "{\"action\":\"androidAppInfo\"}", INFO_TIMEOUT_MS) ?: return null
        return parseHostAppInfoManifest(body)
    }

    /**
     * Asks a paired LAN host to prepare and verify the release APK locally, returning its
     * single-use same-origin LAN download URL or null when unavailable.
     */
    internal fun prepareLanApkUrl(
        rawLanOrigin: String,
        cookieHeader: String,
        expected: UpdateManifest,
        transfer: UpdateTransfer,
    ): String? {
        val origin = HostUrlPolicy.normalizeHostOrigin(rawLanOrigin) ?: return null
        val host = try {
            URI(origin).host
        } catch (_: URISyntaxException) {
            null
        } ?: return null
        if (!HostUrlPolicy.isPrivateOrLoopbackHost(host) || cookieHeader.isBlank()) return null
        val body = postManage(origin, cookieHeader, "{\"action\":\"androidAppPrepareLan\"}", PREPARE_TIMEOUT_MS, transfer)
            ?: return null
        return parseLanPrepareResponse(body, origin, expected)
    }

    private fun postManage(origin: String, cookieHeader: String, payload: String, readTimeoutMs: Int, transfer: UpdateTransfer? = null): String? {
        var connection: HttpURLConnection? = null
        return try {
            val opened = URL("$origin$MANAGE_PATH").openConnection() as? HttpURLConnection ?: return null
            connection = opened
            if (transfer?.attach(opened) == false) return null
            opened.instanceFollowRedirects = false
            opened.connectTimeout = UpdateChecker.TIMEOUT_MS
            opened.readTimeout = readTimeoutMs
            opened.useCaches = false
            opened.requestMethod = "POST"
            opened.doOutput = true
            opened.setRequestProperty("Content-Type", "application/json")
            opened.setRequestProperty("Accept", "application/json")
            opened.setRequestProperty("Origin", origin)
            opened.setRequestProperty("Cookie", cookieHeader)
            opened.setRequestProperty("User-Agent", USER_AGENT)
            val bytes = payload.toByteArray(StandardCharsets.UTF_8)
            opened.setFixedLengthStreamingMode(bytes.size)
            opened.outputStream.use { it.write(bytes) }
            if (opened.responseCode !in 200..299) return null
            readLimited(opened.inputStream, MAX_RESPONSE_BYTES)
        } catch (_: IOException) {
            null
        } catch (_: SecurityException) {
            null
        } catch (_: RuntimeException) {
            null
        } finally {
            connection?.let { transfer?.detach(it) }
            connection?.disconnect()
        }
    }

    private fun readLimited(input: InputStream, maxBytes: Int): String? {
        input.use { stream ->
            val out = ByteArrayOutputStream()
            val buffer = ByteArray(4096)
            var total = 0
            while (true) {
                val count = stream.read(buffer)
                if (count < 0) break
                total += count
                if (total > maxBytes) return null
                out.write(buffer, 0, count)
            }
            return out.toString(StandardCharsets.UTF_8.name())
        }
    }

    private fun defaultPort(scheme: String): Int = if (scheme == "https") 443 else 80

    private fun serializeJsonValue(value: JsonValue): String = when (value) {
        is JsonValue.Obj -> value.fields.entries.joinToString(prefix = "{", postfix = "}") { (k, v) ->
            "${quoteJson(k)}:${serializeJsonValue(v)}"
        }
        is JsonValue.Arr -> value.items.joinToString(prefix = "[", postfix = "]") { serializeJsonValue(it) }
        is JsonValue.Str -> quoteJson(value.value)
        is JsonValue.Num -> value.raw
        is JsonValue.Bool -> if (value.value) "true" else "false"
        JsonValue.Null -> "null"
    }

    private fun quoteJson(raw: String): String {
        val sb = StringBuilder(raw.length + 2)
        sb.append('"')
        for (c in raw) {
            when (c) {
                '"' -> sb.append("\\\"")
                '\\' -> sb.append("\\\\")
                '\b' -> sb.append("\\b")
                '\u000C' -> sb.append("\\f")
                '\n' -> sb.append("\\n")
                '\r' -> sb.append("\\r")
                '\t' -> sb.append("\\t")
                else -> if (c < ' ') {
                    sb.append(String.format(Locale.ROOT, "\\u%04x", c.code))
                } else {
                    sb.append(c)
                }
            }
        }
        sb.append('"')
        return sb.toString()
    }
}
