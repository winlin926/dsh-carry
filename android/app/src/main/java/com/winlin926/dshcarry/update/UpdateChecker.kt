package com.winlin926.dshcarry.update

import android.content.Context
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.os.Build
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL

/** Stable, UI-agnostic error codes for update checks. */
enum class UpdateCheckError {
    NETWORK,
    TIMEOUT,
    HTTP,
    BLOCKED_URL,
    TOO_MANY_REDIRECTS,
    RESPONSE_TOO_LARGE,
    INVALID_MANIFEST,
    INVALID_MIN_SDK,
    INVALID_VERSION,
    INVALID_NOTES,
}

sealed interface UpdateCheckResult {
    data class Available(val manifest: UpdateManifest) : UpdateCheckResult

    data class UpToDate(val currentVersionCode: Int, val latestVersionCode: Int) : UpdateCheckResult

    /** No published GitHub release or no android-update.json asset yet (404/410/missing asset). */
    data object NoPublishedRelease : UpdateCheckResult

    /** Automatic check skipped because the last check was less than the interval ago. */
    data class Throttled(val lastCheckedAtMillis: Long, val nextCheckAtMillis: Long) : UpdateCheckResult

    /** [detail] is technical diagnostics only; map [code] to localized UI text. */
    data class Error(val code: UpdateCheckError, val detail: String? = null) : UpdateCheckResult
}

/** Requests and completions arrive on the main thread. Only an explicit tap needs a result. */
internal class UpdateChecks(private val showChecking: (Boolean) -> Unit) {
    private var running = false
    private var manualReply: ((ManualCheckOutcome) -> Unit)? = null

    fun request(
        force: Boolean,
        reply: ((ManualCheckOutcome) -> Unit)?,
        launch: (Boolean, (ManualCheckOutcome?) -> Unit) -> Unit,
    ) {
        if (reply != null) {
            if (manualReply == null) showChecking(true)
            manualReply = reply
        }
        if (running) return
        running = true
        launch(force || reply != null) { outcome ->
            running = false
            val deliver = manualReply ?: return@launch
            // A throttled background check did no network I/O. The tap still needs a real check.
            if (outcome == null) return@launch request(true, deliver, launch)
            manualReply = null
            showChecking(false)
            deliver(outcome)
        }
    }
}

class UpdateResponseTooLargeException(message: String) : IOException(message)

/** Single-hop HTTP response returned by an [UpdateTransport]. Redirects are handled by callers. */
class UpdateHttpResponse(
    val statusCode: Int,
    val location: String? = null,
    val body: ByteArray? = null,
)

/** Injectable single-hop GET transport. Implementations must not follow redirects themselves. */
fun interface UpdateTransport {
    @Throws(IOException::class)
    fun get(url: String, maxBytes: Int, headers: Map<String, String>): UpdateHttpResponse
}

/** Default transport using the platform TLS stack (system trust store, default hostname verification). */
object UrlConnectionUpdateTransport : UpdateTransport {
    override fun get(url: String, maxBytes: Int, headers: Map<String, String>): UpdateHttpResponse {
        val connection = (URL(url).openConnection() as? HttpURLConnection)
            ?: throw IOException("Unsupported URL protocol")
        try {
            connection.instanceFollowRedirects = false
            connection.connectTimeout = UpdateChecker.TIMEOUT_MS
            connection.readTimeout = UpdateChecker.TIMEOUT_MS
            connection.useCaches = false
            connection.requestMethod = "GET"
            connection.setRequestProperty("Accept-Encoding", "identity")
            for ((name, value) in headers) connection.setRequestProperty(name, value)
            val status = connection.responseCode
            val location = connection.getHeaderField("Location")
            if (status in 200..299) {
                if (connection.contentLengthLong > maxBytes.toLong()) {
                    throw UpdateResponseTooLargeException("Response exceeds $maxBytes bytes")
                }
                val body = connection.inputStream.use { readLimited(it, maxBytes) }
                return UpdateHttpResponse(status, location, body)
            }
            return UpdateHttpResponse(status, location, null)
        } finally {
            connection.disconnect()
        }
    }
}

internal fun readLimited(input: InputStream, maxBytes: Int): ByteArray {
    val out = ByteArrayOutputStream()
    val buffer = ByteArray(8192)
    var total = 0
    while (true) {
        val count = input.read(buffer)
        if (count < 0) break
        total += count
        if (total > maxBytes) throw UpdateResponseTooLargeException("Response exceeds $maxBytes bytes")
        out.write(buffer, 0, count)
    }
    return out.toByteArray()
}

/**
 * Checks the published update manifest without touching UI or opening any browser.
 *
 * Automatic checks are throttled to at most one attempt per [DEFAULT_MIN_CHECK_INTERVAL_MS] (24 hours,
 * sliding window, measured with [clock]) using SharedPreferences key [KEY_LAST_CHECK_AT].
 * Manual checks pass force=true to ignore the throttle. Both attempts update the timestamp.
 *
 * Try the release asset, the Releases API, then the paired computer when available.
 * Every URL and every redirect hop must pass [UpdateUrlPolicy] (HTTPS, allowlisted host, port 443).
 */
class UpdateChecker(
    private val preferences: SharedPreferences?,
    private val currentVersionCode: Int,
    private val clock: () -> Long = { System.currentTimeMillis() },
    private val transport: UpdateTransport = UrlConnectionUpdateTransport,
    private val minCheckIntervalMs: Long = DEFAULT_MIN_CHECK_INTERVAL_MS,
) {
    constructor(context: Context) : this(
        preferences = context.applicationContext.getSharedPreferences(PREFERENCES_NAME, Context.MODE_PRIVATE),
        currentVersionCode = installedVersionCode(context),
    )

    @Volatile
    private var memoryLastCheckAt: Long = 0L

    fun lastCheckedAtMillis(): Long = readLastCheckAt()

    /** Blocking check; call from a background thread or use [check]. Synchronized for timestamp consistency. */
    @Synchronized
    fun checkBlocking(
        force: Boolean = false,
        hostFallback: (() -> UpdateManifest?)? = null,
    ): UpdateCheckResult {
        val now = clock()
        val last = readLastCheckAt()
        if (!force && last > 0L && now >= last && now - last < minCheckIntervalMs) {
            val next = if (Long.MAX_VALUE - last < minCheckIntervalMs) Long.MAX_VALUE else last + minCheckIntervalMs
            return UpdateCheckResult.Throttled(lastCheckedAtMillis = last, nextCheckAtMillis = next)
        }
        writeLastCheckAt(now)
        return performCheck(hostFallback)
    }

    /** Suspending check; performs network I/O on [Dispatchers.IO]. */
    suspend fun check(
        force: Boolean = false,
        hostFallback: (() -> UpdateManifest?)? = null,
    ): UpdateCheckResult = withContext(Dispatchers.IO) { checkBlocking(force, hostFallback) }

    private fun readLastCheckAt(): Long {
        val stored = preferences ?: return memoryLastCheckAt
        return try {
            stored.getLong(KEY_LAST_CHECK_AT, 0L)
        } catch (_: Exception) {
            memoryLastCheckAt
        }
    }

    private fun writeLastCheckAt(value: Long) {
        memoryLastCheckAt = value
        try {
            preferences?.edit()?.putLong(KEY_LAST_CHECK_AT, value)?.apply()
        } catch (_: Exception) {
            // Throttling is best-effort; a storage failure must never break update checks.
        }
    }

    private fun performCheck(hostFallback: (() -> UpdateManifest?)?): UpdateCheckResult {
        var lastFailure: UpdateCheckResult.Error? = null
        var manifestFailure: UpdateCheckResult.Error? = null
        fun recordFailure(outcome: FetchOutcome.Failed) {
            lastFailure = UpdateCheckResult.Error(outcome.error, outcome.detail)
            if (outcome.error in setOf(UpdateCheckError.INVALID_MIN_SDK, UpdateCheckError.INVALID_VERSION, UpdateCheckError.INVALID_NOTES)) {
                manifestFailure = lastFailure
            }
        }
        var anyNoRelease = false
        var apiNoRelease = false

        when (val outcome = fetchManifest(PRIMARY_MANIFEST_URL)) {
            is FetchOutcome.Ok -> return toResult(outcome.manifest)
            is FetchOutcome.NotFound -> anyNoRelease = true
            is FetchOutcome.Failed -> recordFailure(outcome)
        }

        when (val apiFetch = fetchFollowingRedirects(RELEASES_API_URL, MAX_RELEASE_API_BYTES, "application/vnd.github+json")) {
            is HttpFetch.Failure -> lastFailure = UpdateCheckResult.Error(apiFetch.code, apiFetch.detail)
            is HttpFetch.Response -> {
                when (val status = apiFetch.statusCode) {
                    404, 410 -> {
                        anyNoRelease = true
                        apiNoRelease = true
                    }
                    in 200..299 -> {
                        val body = apiFetch.body?.let { String(it, Charsets.UTF_8) } ?: ""
                        when (val lookup = findManifestAssetUrl(body)) {
                            is AssetLookup.Missing -> {
                                anyNoRelease = true
                                apiNoRelease = true
                            }
                            is AssetLookup.Failed -> lastFailure = UpdateCheckResult.Error(lookup.error, lookup.detail)
                            is AssetLookup.Found -> {
                                when (val outcome = fetchManifest(lookup.url)) {
                                    is FetchOutcome.Ok -> return toResult(outcome.manifest)
                                    is FetchOutcome.NotFound -> anyNoRelease = true
                                    is FetchOutcome.Failed -> recordFailure(outcome)
                                }
                            }
                        }
                    }
                    else -> lastFailure = UpdateCheckResult.Error(UpdateCheckError.HTTP, "Releases API HTTP $status")
                }
            }
        }

        if (hostFallback != null) {
            val fallbackManifest = try {
                hostFallback()
            } catch (_: Throwable) {
                null
            }
            if (fallbackManifest != null) return toResult(fallbackManifest)
        }

        manifestFailure?.let { return it }
        if (apiNoRelease || (lastFailure == null && anyNoRelease)) return UpdateCheckResult.NoPublishedRelease
        return lastFailure ?: UpdateCheckResult.Error(UpdateCheckError.NETWORK, "No update source returned a manifest")
    }

    private fun toResult(manifest: UpdateManifest): UpdateCheckResult = if (manifest.versionCode > currentVersionCode) {
        UpdateCheckResult.Available(manifest)
    } else {
        UpdateCheckResult.UpToDate(currentVersionCode = currentVersionCode, latestVersionCode = manifest.versionCode)
    }

    private fun fetchManifest(url: String): FetchOutcome {
        return when (val fetched = fetchFollowingRedirects(url, MAX_MANIFEST_BYTES, "application/json")) {
            is HttpFetch.Failure -> FetchOutcome.Failed(fetched.code, fetched.detail)
            is HttpFetch.Response -> when (val status = fetched.statusCode) {
                404, 410 -> FetchOutcome.NotFound
                in 200..299 -> {
                    val text = fetched.body?.let { String(it, Charsets.UTF_8) } ?: ""
                    try {
                        FetchOutcome.Ok(UpdateManifest.parse(text))
                    } catch (e: UpdateManifestException) {
                        val code = when (e.code) {
                            UpdateManifestError.INVALID_MIN_SDK -> UpdateCheckError.INVALID_MIN_SDK
                            UpdateManifestError.INVALID_VERSION_NAME, UpdateManifestError.INVALID_VERSION_CODE -> UpdateCheckError.INVALID_VERSION
                            UpdateManifestError.INVALID_NOTES -> UpdateCheckError.INVALID_NOTES
                            else -> UpdateCheckError.INVALID_MANIFEST
                        }
                        FetchOutcome.Failed(code, e.code.name)
                    }
                }
                else -> FetchOutcome.Failed(UpdateCheckError.HTTP, "HTTP $status")
            }
        }
    }

    private fun fetchFollowingRedirects(initialUrl: String, maxBytes: Int, accept: String): HttpFetch {
        if (!UpdateUrlPolicy.isAllowedHttpsUrl(initialUrl)) {
            return HttpFetch.Failure(UpdateCheckError.BLOCKED_URL, "URL is not an allowlisted HTTPS URL")
        }
        var current = initialUrl
        var redirects = 0
        while (true) {
            val response = try {
                transport.get(current, maxBytes, mapOf("Accept" to accept, "User-Agent" to USER_AGENT))
            } catch (e: UpdateResponseTooLargeException) {
                return HttpFetch.Failure(UpdateCheckError.RESPONSE_TOO_LARGE, e.message)
            } catch (e: SocketTimeoutException) {
                return HttpFetch.Failure(UpdateCheckError.TIMEOUT, e.javaClass.simpleName)
            } catch (e: IOException) {
                return HttpFetch.Failure(UpdateCheckError.NETWORK, e.javaClass.simpleName)
            } catch (e: RuntimeException) {
                return HttpFetch.Failure(UpdateCheckError.NETWORK, e.javaClass.simpleName)
            }
            val status = response.statusCode
            if (status in 300..399) {
                val location = response.location
                if (location.isNullOrBlank()) {
                    return HttpFetch.Failure(UpdateCheckError.HTTP, "HTTP $status without Location")
                }
                val next = UpdateUrlPolicy.resolveRedirect(current, location)
                    ?: return HttpFetch.Failure(UpdateCheckError.BLOCKED_URL, "Malformed redirect Location")
                redirects++
                if (redirects > MAX_REDIRECTS) {
                    return HttpFetch.Failure(UpdateCheckError.TOO_MANY_REDIRECTS, "More than $MAX_REDIRECTS redirects")
                }
                current = next
                continue
            }
            val body = response.body
            if (body != null && body.size > maxBytes) {
                return HttpFetch.Failure(UpdateCheckError.RESPONSE_TOO_LARGE, "Response exceeds $maxBytes bytes")
            }
            return HttpFetch.Response(status, body)
        }
    }

    private fun findManifestAssetUrl(apiJson: String): AssetLookup {
        val root = try {
            StrictJson.parse(apiJson)
        } catch (e: JsonSyntaxException) {
            return AssetLookup.Failed(UpdateCheckError.INVALID_MANIFEST, "Invalid releases API JSON: ${e.message}")
        }
        val fields = (root as? JsonValue.Obj)?.fields
            ?: return AssetLookup.Failed(UpdateCheckError.INVALID_MANIFEST, "Releases API root is not an object")
        val assets = fields["assets"] as? JsonValue.Arr ?: return AssetLookup.Missing
        for (item in assets.items) {
            val obj = item as? JsonValue.Obj ?: continue
            val name = (obj.fields["name"] as? JsonValue.Str)?.value ?: continue
            if (name != MANIFEST_ASSET_NAME) continue
            val url = (obj.fields["browser_download_url"] as? JsonValue.Str)?.value
                ?: return AssetLookup.Failed(UpdateCheckError.INVALID_MANIFEST, "Release asset has no browser_download_url")
            return AssetLookup.Found(url)
        }
        return AssetLookup.Missing
    }

    private sealed interface FetchOutcome {
        data class Ok(val manifest: UpdateManifest) : FetchOutcome
        data object NotFound : FetchOutcome
        data class Failed(val error: UpdateCheckError, val detail: String?) : FetchOutcome
    }

    private sealed interface HttpFetch {
        data class Response(val statusCode: Int, val body: ByteArray?) : HttpFetch
        data class Failure(val code: UpdateCheckError, val detail: String?) : HttpFetch
    }

    private sealed interface AssetLookup {
        data class Found(val url: String) : AssetLookup
        data object Missing : AssetLookup
        data class Failed(val error: UpdateCheckError, val detail: String?) : AssetLookup
    }

    companion object {
        const val PREFERENCES_NAME = "dsh_carry_update"
        const val KEY_LAST_CHECK_AT = "last_update_check_at"
        const val DEFAULT_MIN_CHECK_INTERVAL_MS = 24L * 60L * 60L * 1000L
        const val TIMEOUT_MS = 8000
        const val MAX_REDIRECTS = 5
        const val PRIMARY_MANIFEST_URL =
            "https://github.com/winlin926/dsh-carry/releases/latest/download/android-update.json"
        const val RELEASES_API_URL = "https://api.github.com/repos/winlin926/dsh-carry/releases/latest"
        const val MANIFEST_ASSET_NAME = "android-update.json"
        const val MAX_MANIFEST_BYTES = 256 * 1024
        const val MAX_RELEASE_API_BYTES = 256 * 1024
        private const val USER_AGENT = "dsh-carry-android"

        /** Reads the installed app's versionCode (longVersionCode on API 28+, legacy versionCode before). */
        fun installedVersionCode(context: Context): Int {
            val packageManager = context.packageManager
            val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                packageManager.getPackageInfo(context.packageName, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                packageManager.getPackageInfo(context.packageName, 0)
            }
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                info.longVersionCode.toInt()
            } else {
                @Suppress("DEPRECATION")
                info.versionCode
            }
        }
    }
}
