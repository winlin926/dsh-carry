package com.winlin926.dshcarry.update

import android.app.PendingIntent
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.SocketTimeoutException
import java.net.URL
import java.security.MessageDigest

/** Pure HTTP Range resume validation helper for JVM tests and resumable APK downloads. */
object HttpRangePolicy {
    private val CONTENT_RANGE_REGEX = Regex("^bytes\\s+(\\d+)-(\\d+)/(\\d+)$", RegexOption.IGNORE_CASE)

    data class RangeDecision(
        val append: Boolean,
        val startOffset: Long,
        val expectedRemainingBytes: Long,
    )

    /**
     * Validates an HTTP response when resuming from [requestedOffset].
     *
     * - HTTP 206 with matching `Content-Range: bytes <offset>-<total-1>/<total>` resumes in append mode.
     * - HTTP 200 falls back to a clean restart from byte 0.
     * - Any mismatched 206 range returns null so the caller rejects or restarts cleanly.
     */
    fun decide(
        statusCode: Int,
        requestedOffset: Long,
        expectedTotalSize: Long,
        contentRangeHeader: String?,
        declaredContentLength: Long,
    ): RangeDecision? {
        if (expectedTotalSize <= 0L) return null
        if (statusCode == 200) {
            if (declaredContentLength >= 0L && declaredContentLength != expectedTotalSize) return null
            return RangeDecision(append = false, startOffset = 0L, expectedRemainingBytes = expectedTotalSize)
        }
        if (statusCode == 206 && requestedOffset > 0L && requestedOffset < expectedTotalSize) {
            val header = contentRangeHeader?.trim() ?: return null
            val match = CONTENT_RANGE_REGEX.matchEntire(header) ?: return null
            val start = match.groupValues[1].toLongOrNull() ?: return null
            val end = match.groupValues[2].toLongOrNull() ?: return null
            val total = match.groupValues[3].toLongOrNull() ?: return null
            if (start != requestedOffset || total != expectedTotalSize || end != expectedTotalSize - 1L) {
                return null
            }
            val expectedRemaining = expectedTotalSize - requestedOffset
            if (declaredContentLength >= 0L && declaredContentLength != expectedRemaining) return null
            return RangeDecision(append = true, startOffset = requestedOffset, expectedRemainingBytes = expectedRemaining)
        }
        return null
    }
}

/** Result of downloading (with optional HTTP Range resume) and verifying an update APK on disk. */
sealed interface PreparedApkResult {
    data class Ready(val apkFile: File) : PreparedApkResult
    data object Cancelled : PreparedApkResult
    data class Failed(val code: InstallError, val detail: String? = null) : PreparedApkResult
}

/** Stable, UI-agnostic failure codes for downloading and verifying an update APK. */
enum class InstallError {
    BLOCKED_URL,
    TOO_MANY_REDIRECTS,
    TIMEOUT,
    NETWORK,
    HTTP,
    TOO_LARGE,
    SIZE_MISMATCH,
    HASH_MISMATCH,
    INSTALLED_SIGNER_UNAVAILABLE,
    ARCHIVE_SIGNER_UNAVAILABLE,
    SIGNER_MISMATCH,
    STORAGE,
    PROVIDER_UNAVAILABLE,
    INSTALLER_UNAVAILABLE,
}

sealed interface InstallResult {
    /**
     * The verified APK was streamed into a system-managed PackageInstaller session and committed.
     * [ApkInstallResultReceiver] will deliver the confirmation prompt or terminal status via
     * [ApkInstallSessionBus].
     */
    data class SessionCommitted(val versionName: String, val versionCode: Int, val sessionId: Int) : InstallResult

    /**
     * Hardened ACTION_VIEW fallback intent ready to be launched from a foreground Activity on the
     * main thread (avoids Android 14+ background activity launch restrictions).
     */
    data class LaunchIntentReady(
        val versionName: String,
        val versionCode: Int,
        val launchIntent: Intent,
        val apkUri: Uri,
    ) : InstallResult

    /** Android 8+ requires the user to allow "Install unknown apps" for this app first. */
    data class NeedsInstallPermission(val permissionIntent: Intent) : InstallResult

    /** [detail] is technical diagnostics only; map [code] to localized UI text. */
    data class Failed(val code: InstallError, val detail: String? = null) : InstallResult
}

/**
 * Downloads android-update.json's APK into filesDir/updates, verifies it twice, then installs via
 * PackageInstaller.Session (default on Honor/Huawei/OPPO/vivo/Samsung/AOSP) or a hardened
 * FileProvider ACTION_VIEW intent (default on MIUI/HyperOS and compatibility fallback).
 *
 * Verification order:
 * 1. HTTPS allowlist + manual redirects; stream to *.apk.part with a 160 MiB cap (Content-Length + actual bytes).
 * 2. File size == manifest.size and SHA-256(file) == manifest.sha256.
 * 3. Installed app signing certificate SHA-256 == manifest.signerSha256.
 * 4. Downloaded APK signing certificate SHA-256 (via getPackageArchiveInfo) == installed signer == manifest signer.
 * Any mismatch deletes the temporary/final APK and never invokes the installer.
 *
 * The optional progress callback receives monotonically non-decreasing percentages 0..100 on the
 * thread executing the download (Dispatchers.IO for [install], the caller's thread for [installBlocking]).
 */
class ApkUpdateInstaller(context: Context) {
    private val appContext: Context = context.applicationContext ?: context

    /** Must match the provider authority declared in AndroidManifest.xml. */
    val providerAuthority: String = "${appContext.packageName}.fileprovider"

    fun canRequestPackageInstalls(): Boolean =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.O || appContext.packageManager.canRequestPackageInstalls()

    /** Settings screen where the user grants per-app unknown-sources install permission. */
    fun createInstallPermissionIntent(): Intent =
        Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${appContext.packageName}")).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }

    /** Suspending download + verification + installer preparation; safe to call from a lifecycle coroutine. */
    suspend fun install(
        manifest: UpdateManifest,
        method: InstallMethod = ApkInstallPolicy.preferredMethod(),
        lanDownloadProvider: (() -> Pair<String, String>?)? = null,
        onProgress: ((Int) -> Unit)? = null,
    ): InstallResult = withContext(Dispatchers.IO) { installBlocking(manifest, method, lanDownloadProvider, onProgress) }

    /** Returns the final verified APK file if already present on disk with matching size and SHA-256. */
    fun findVerifiedReadyApk(manifest: UpdateManifest): File? {
        val file = finalApkFileFor(manifest)
        if (!file.isFile || file.length() != manifest.size) return null
        val matched = runCatching { constantTimeEquals(sha256Hex(file), manifest.sha256) }.getOrDefault(false)
        return if (matched) file else null
    }

    /** Returns how many resumable bytes are currently buffered in the .part file (0 when none/invalid). */
    fun partialDownloadBytes(manifest: UpdateManifest): Long {
        val part = partApkFileFor(manifest)
        if (!part.isFile) return 0L
        val len = part.length()
        return if (len in 1L until manifest.size) len else 0L
    }

    /** Removes any in-progress .part file when the user explicitly cancels a download. */
    fun deletePartialFor(manifest: UpdateManifest) {
        runCatching { partApkFileFor(manifest).delete() }
    }

    private fun updatesDirectory(): File = File(appContext.filesDir, UPDATES_DIR_NAME)

    private fun safeVersionSegment(manifest: UpdateManifest): String =
        manifest.versionName.replace(Regex("[^0-9A-Za-z.+-]"), "_")

    private fun finalApkFileFor(manifest: UpdateManifest): File =
        File(updatesDirectory(), "dsh-carry-v${safeVersionSegment(manifest)}.apk")

    private fun partApkFileFor(manifest: UpdateManifest): File =
        File(updatesDirectory(), "dsh-carry-v${safeVersionSegment(manifest)}.apk.part")

    /**
     * Downloads (resuming from any valid .part file via HTTP Range) and performs full size,
     * SHA-256, installed-signer, and archive-signer verification without launching the installer.
     *
     * Explicit cancellation deletes the .part file; network errors or process termination keep it
     * so the next attempt can resume without wasting bandwidth.
     */
    @Synchronized
    internal fun prepareAndVerifyApk(
        manifest: UpdateManifest,
        lanDownloadProvider: (() -> Pair<String, String>?)? = null,
        transfer: UpdateTransfer = UpdateTransfer(),
        onProgressBytes: ((downloadedBytes: Long, totalBytes: Long, percent: Int) -> Unit)? = null,
        onVerifying: (() -> Unit)? = null,
    ): PreparedApkResult {
        if (transfer.cancelled) return PreparedApkResult.Cancelled
        val installedCode = runCatching { UpdateChecker.installedVersionCode(appContext) }.getOrNull()
        if (installedCode != null && manifest.versionCode <= installedCode) {
            return PreparedApkResult.Failed(InstallError.SIGNER_MISMATCH, "Refusing downgrade or identical versionCode")
        }

        val updatesDir = updatesDirectory()
        val legacyCacheDir = File(appContext.cacheDir, UPDATES_DIR_NAME)
        if (!updatesDir.exists() && !updatesDir.mkdirs()) {
            return PreparedApkResult.Failed(InstallError.STORAGE, "Cannot create updates directory")
        }
        val finalFile = finalApkFileFor(manifest)
        val partFile = partApkFileFor(manifest)
        synchronized(transfer) {
            if (transfer.cancelled) return PreparedApkResult.Cancelled
            // Keep current version's final APK or resumable .part file; clean older versions and legacy cache.
            ApkInstallPolicy.cleanupStaleApks(
                directories = listOf(legacyCacheDir),
            )
            updatesDir.listFiles()?.forEach { candidate ->
                if (!candidate.isFile) return@forEach
                val name = candidate.name
                val isUpdateArtifact = name.startsWith("dsh-carry-v") &&
                    (name.endsWith(".apk") || name.endsWith(".apk.part"))
                if (isUpdateArtifact && name != finalFile.name && name != partFile.name) {
                    runCatching { candidate.delete() }
                }
            }
            if (partFile.isFile && (partFile.length() <= 0L || partFile.length() > manifest.size)) {
                partFile.delete()
            }
        }

        var lastPercent = -1
        var lastReportedBytes = -1L
        val reportBytes: (Long, Long) -> Unit = { downloaded, total ->
            val safeTotal = total.coerceAtLeast(1L)
            val safeDownloaded = downloaded.coerceIn(0L, safeTotal)
            val percent = ((safeDownloaded * 100L) / safeTotal).toInt().coerceIn(0, 100)
            if (percent != lastPercent || safeDownloaded == safeTotal || safeDownloaded - lastReportedBytes >= 256 * 1024L) {
                lastPercent = percent
                lastReportedBytes = safeDownloaded
                onProgressBytes?.invoke(safeDownloaded, safeTotal, percent)
            }
        }

        val cachedVerified = findVerifiedReadyApk(manifest) != null
        synchronized(transfer) {
            if (transfer.cancelled) return PreparedApkResult.Cancelled
            if (cachedVerified) partFile.delete() else finalFile.delete()
        }
        if (cachedVerified) {
            reportBytes(manifest.size, manifest.size)
        } else {
            var download: DownloadOutcome? = null
            if (lanDownloadProvider != null && !transfer.cancelled) {
                val lanTarget = try {
                    lanDownloadProvider()
                } catch (_: Throwable) {
                    null
                }
                val validatedLanUrl = lanTarget?.let { (origin, url) ->
                    HostUpdateRelay.validateLanDownloadUrl(url, origin)
                }
                if (validatedLanUrl != null) {
                    val lanOutcome = try {
                        downloadLanToPart(validatedLanUrl, manifest, partFile, transfer, reportBytes)
                    } catch (_: Throwable) {
                        DownloadOutcome.Failed(InstallError.NETWORK, "LAN download failed")
                    }
                    if (lanOutcome is DownloadOutcome.Done || lanOutcome is DownloadOutcome.Cancelled) {
                        download = lanOutcome
                    } else if (!transfer.cancelled) {
                        // LAN relay is best-effort acceleration; keep valid partial bytes and fall back to GitHub HTTPS.
                        lastPercent = -1
                        lastReportedBytes = -1L
                        reportBytes(partialDownloadBytes(manifest), manifest.size)
                    }
                }
            }
            if (transfer.cancelled) return PreparedApkResult.Cancelled
            if (download == null) {
                download = try {
                    downloadToPart(manifest, partFile, transfer, reportBytes)
                } catch (e: IOException) {
                    return PreparedApkResult.Failed(InstallError.NETWORK, e.javaClass.simpleName)
                } catch (e: SecurityException) {
                    return PreparedApkResult.Failed(InstallError.NETWORK, e.javaClass.simpleName)
                } catch (e: RuntimeException) {
                    return PreparedApkResult.Failed(InstallError.STORAGE, e.javaClass.simpleName)
                }
            }
            synchronized(transfer) {
                if (transfer.cancelled) return PreparedApkResult.Cancelled
                when (download) {
                    is DownloadOutcome.Cancelled -> return PreparedApkResult.Cancelled
                    is DownloadOutcome.Failed -> {
                        if (download.code == InstallError.SIZE_MISMATCH || download.code == InstallError.TOO_LARGE) {
                            partFile.delete()
                        }
                        return PreparedApkResult.Failed(download.code, download.detail)
                    }
                    DownloadOutcome.Done -> {
                        if (!partFile.renameTo(finalFile)) {
                            partFile.delete()
                            finalFile.delete()
                            return PreparedApkResult.Failed(InstallError.STORAGE, "Cannot finalize downloaded APK")
                        }
                    }
                }
            }
            reportBytes(manifest.size, manifest.size)
        }

        if (transfer.cancelled) return PreparedApkResult.Cancelled
        onVerifying?.invoke()

        val fileSha = try {
            sha256Hex(finalFile)
        } catch (e: IOException) {
            finalFile.delete()
            return PreparedApkResult.Failed(InstallError.STORAGE, "Cannot read downloaded APK")
        }
        if (!constantTimeEquals(fileSha, manifest.sha256)) {
            finalFile.delete()
            return PreparedApkResult.Failed(InstallError.HASH_MISMATCH, "Downloaded APK SHA-256 does not match manifest")
        }

        val installedSigner = readInstalledSignerSha256()
        if (installedSigner == null) {
            finalFile.delete()
            return PreparedApkResult.Failed(InstallError.INSTALLED_SIGNER_UNAVAILABLE, "Cannot read installed app signing certificate")
        }
        if (!constantTimeEquals(installedSigner, manifest.signerSha256)) {
            finalFile.delete()
            return PreparedApkResult.Failed(InstallError.SIGNER_MISMATCH, "Installed app signer does not match manifest")
        }

        val archiveSigner = readArchiveSignerSha256(finalFile)
        if (archiveSigner == null) {
            finalFile.delete()
            return PreparedApkResult.Failed(InstallError.ARCHIVE_SIGNER_UNAVAILABLE, "Cannot read signing certificate from downloaded APK")
        }
        if (!constantTimeEquals(archiveSigner, installedSigner) || !constantTimeEquals(archiveSigner, manifest.signerSha256)) {
            finalFile.delete()
            return PreparedApkResult.Failed(InstallError.SIGNER_MISMATCH, "Downloaded APK signer does not match the installed app")
        }

        return PreparedApkResult.Ready(finalFile)
    }

    /** Re-verifies permissions and launches a previously verified APK via [method]. */
    @Synchronized
    fun launchVerifiedApk(
        manifest: UpdateManifest,
        finalFile: File,
        method: InstallMethod = ApkInstallPolicy.preferredMethod(),
    ): InstallResult {
        if (!canRequestPackageInstalls()) {
            return InstallResult.NeedsInstallPermission(createInstallPermissionIntent())
        }
        if (!finalFile.isFile || finalFile.length() != manifest.size) {
            return InstallResult.Failed(InstallError.SIZE_MISMATCH, "Verified APK is no longer present")
        }
        val shaOk = runCatching { constantTimeEquals(sha256Hex(finalFile), manifest.sha256) }.getOrDefault(false)
        if (!shaOk) {
            finalFile.delete()
            return InstallResult.Failed(InstallError.HASH_MISMATCH, "Verified APK hash mismatch")
        }
        val installedSigner = readInstalledSignerSha256()
            ?: return InstallResult.Failed(InstallError.INSTALLED_SIGNER_UNAVAILABLE, "Cannot read installed app signing certificate")
        val archiveSigner = readArchiveSignerSha256(finalFile)
            ?: return InstallResult.Failed(InstallError.ARCHIVE_SIGNER_UNAVAILABLE, "Cannot read signing certificate from downloaded APK")
        if (!constantTimeEquals(installedSigner, manifest.signerSha256) || !constantTimeEquals(archiveSigner, installedSigner)) {
            finalFile.delete()
            return InstallResult.Failed(InstallError.SIGNER_MISMATCH, "Downloaded APK signer does not match the installed app")
        }
        return when (method) {
            InstallMethod.SESSION -> commitPackageInstallerSession(manifest, finalFile)
                ?: buildLegacyLaunchResult(manifest, finalFile)
            InstallMethod.LEGACY_INTENT -> buildLegacyLaunchResult(manifest, finalFile)
        }
    }

    /**
     * Blocking variant for callers that already manage their own background thread.
     *
     * When [lanDownloadProvider] supplies `(expectedLanOrigin, rawLanDownloadUrl)` from the paired
     * computer's `androidAppPrepareLan`, the APK is streamed over local LAN first and automatically
     * falls back to [UpdateManifest.apkUrl] (GitHub HTTPS) on any LAN failure. Regardless of source,
     * the file must still pass versionCode (no downgrade), byte size, SHA-256, and signing certificate
     * verification against the currently installed APK.
     */
    @Synchronized
    fun installBlocking(
        manifest: UpdateManifest,
        method: InstallMethod = ApkInstallPolicy.preferredMethod(),
        lanDownloadProvider: (() -> Pair<String, String>?)? = null,
        onProgress: ((Int) -> Unit)? = null,
    ): InstallResult {
        if (!canRequestPackageInstalls()) {
            return InstallResult.NeedsInstallPermission(createInstallPermissionIntent())
        }
        val prepared = prepareAndVerifyApk(
            manifest = manifest,
            lanDownloadProvider = lanDownloadProvider,
            onProgressBytes = { _, _, percent -> onProgress?.invoke(percent) },
        )
        return when (prepared) {
            is PreparedApkResult.Ready -> launchVerifiedApk(manifest, prepared.apkFile, method)
            PreparedApkResult.Cancelled -> InstallResult.Failed(InstallError.NETWORK, "Cancelled")
            is PreparedApkResult.Failed -> InstallResult.Failed(prepared.code, prepared.detail)
        }
    }

    /**
     * Streams [finalFile] into a system-managed [PackageInstaller.Session] and commits it with an
     * explicit FLAG_MUTABLE PendingIntent targeting [ApkInstallResultReceiver]. Returns null when
     * session creation/staging fails synchronously so the caller can fall back to [buildLegacyLaunchResult].
     */
    private fun commitPackageInstallerSession(manifest: UpdateManifest, finalFile: File): InstallResult? {
        val packageInstaller = appContext.packageManager.packageInstaller
        abandonOwnStaleSessions(packageInstaller)

        val fileLength = finalFile.length()
        if (fileLength <= 0L) return null

        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(appContext.packageName)
            setSize(fileLength)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                setPackageSource(PackageInstaller.PACKAGE_SOURCE_OTHER)
            }
        }

        var sessionId = -1
        var session: PackageInstaller.Session? = null
        return try {
            sessionId = packageInstaller.createSession(params)
            session = packageInstaller.openSession(sessionId)
            FileInputStream(finalFile).use { input ->
                session.openWrite("base.apk", 0L, fileLength).use { output ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        if (count > 0) output.write(buffer, 0, count)
                    }
                    session.fsync(output)
                }
            }

            // Register before commit so fast ROM callbacks always resolve the active manifest.
            ApkInstallSessionBus.registerActiveSession(sessionId, manifest, InstallMethod.SESSION)

            val callbackIntent = Intent(appContext, ApkInstallResultReceiver::class.java).apply {
                action = ApkInstallResultReceiver.ACTION_INSTALL_RESULT
                setPackage(appContext.packageName)
            }
            val pendingFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
            } else {
                PendingIntent.FLAG_UPDATE_CURRENT
            }
            val statusReceiver = PendingIntent.getBroadcast(
                appContext,
                sessionId,
                callbackIntent,
                pendingFlags,
            )
            session.commit(statusReceiver.intentSender)
            session.close()
            session = null
            InstallResult.SessionCommitted(
                versionName = manifest.versionName,
                versionCode = manifest.versionCode,
                sessionId = sessionId,
            )
        } catch (_: Throwable) {
            runCatching { session?.close() }
            if (sessionId >= 0) {
                runCatching { packageInstaller.abandonSession(sessionId) }
            }
            null
        }
    }

    private fun abandonOwnStaleSessions(packageInstaller: PackageInstaller) {
        val ownSessions = runCatching { packageInstaller.mySessions }.getOrNull() ?: return
        for (info in ownSessions) {
            if (info.installerPackageName == appContext.packageName) {
                runCatching { packageInstaller.abandonSession(info.sessionId) }
            }
        }
    }

    private fun buildLegacyLaunchResult(manifest: UpdateManifest, finalFile: File): InstallResult {
        val uri = try {
            FileProvider.getUriForFile(appContext, providerAuthority, finalFile)
        } catch (e: IllegalArgumentException) {
            finalFile.delete()
            return InstallResult.Failed(InstallError.PROVIDER_UNAVAILABLE, e.message ?: "FileProvider is not configured")
        } catch (e: SecurityException) {
            finalFile.delete()
            return InstallResult.Failed(InstallError.PROVIDER_UNAVAILABLE, e.message ?: "FileProvider is not configured")
        }

        val launchIntent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, APK_MIME_TYPE)
            clipData = ClipData.newRawUri("", uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        grantInstallerUriPermissions(launchIntent, uri)
        return InstallResult.LaunchIntentReady(
            versionName = manifest.versionName,
            versionCode = manifest.versionCode,
            launchIntent = launchIntent,
            apkUri = uri,
        )
    }

    private fun grantInstallerUriPermissions(intent: Intent, uri: Uri) {
        val matches = runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                appContext.packageManager.queryIntentActivities(
                    intent,
                    PackageManager.ResolveInfoFlags.of(PackageManager.MATCH_DEFAULT_ONLY.toLong()),
                )
            } else {
                @Suppress("DEPRECATION")
                appContext.packageManager.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY)
            }
        }.getOrNull() ?: return
        for (resolve in matches) {
            val targetPackage = resolve.activityInfo?.packageName ?: continue
            runCatching {
                appContext.grantUriPermission(targetPackage, uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
        }
    }

    private fun downloadLanToPart(
        lanUrl: String,
        manifest: UpdateManifest,
        partFile: File,
        transfer: UpdateTransfer,
        reportBytes: (Long, Long) -> Unit,
    ): DownloadOutcome {
        var retriedAfterRangeReset = false
        while (true) {
            if (transfer.cancelled) return DownloadOutcome.Cancelled
            val existingOffset = if (partFile.isFile && partFile.length() in 1L until manifest.size) partFile.length() else 0L
            val connection = try {
                URL(lanUrl).openConnection() as? HttpURLConnection
            } catch (e: IOException) {
                return DownloadOutcome.Failed(InstallError.NETWORK, e.javaClass.simpleName)
            } catch (e: RuntimeException) {
                return DownloadOutcome.Failed(InstallError.NETWORK, e.javaClass.simpleName)
            } ?: return DownloadOutcome.Failed(InstallError.BLOCKED_URL, "Unsupported URL protocol")
            try {
                if (!transfer.attach(connection)) return DownloadOutcome.Cancelled
                connection.instanceFollowRedirects = false
                connection.connectTimeout = UpdateChecker.TIMEOUT_MS
                connection.readTimeout = 30_000
                connection.useCaches = false
                connection.requestMethod = "GET"
                connection.setRequestProperty("Accept", "application/vnd.android.package-archive, application/octet-stream, */*")
                connection.setRequestProperty("Accept-Encoding", "identity")
                connection.setRequestProperty("User-Agent", USER_AGENT)
                if (existingOffset > 0L) {
                    connection.setRequestProperty("Range", "bytes=$existingOffset-")
                }
                val status = try {
                    connection.responseCode
                } catch (e: SocketTimeoutException) {
                    return DownloadOutcome.Failed(InstallError.TIMEOUT, e.javaClass.simpleName)
                } catch (e: IOException) {
                    return if (transfer.cancelled) DownloadOutcome.Cancelled else DownloadOutcome.Failed(InstallError.NETWORK, e.javaClass.simpleName)
                }
                if (status == 416 && existingOffset > 0L && !retriedAfterRangeReset) {
                    synchronized(transfer) {
                        if (transfer.cancelled) return DownloadOutcome.Cancelled
                        partFile.delete()
                    }
                    retriedAfterRangeReset = true
                    continue
                }
                return streamHttpResponseToPart(
                    connection = connection,
                    status = status,
                    requestedOffset = existingOffset,
                    manifest = manifest,
                    partFile = partFile,
                    transfer = transfer,
                    reportBytes = reportBytes,
                )
            } finally {
                transfer.detach(connection)
                connection.disconnect()
            }
        }
    }

    private fun downloadToPart(
        manifest: UpdateManifest,
        partFile: File,
        transfer: UpdateTransfer,
        reportBytes: (Long, Long) -> Unit,
    ): DownloadOutcome {
        var current = manifest.apkUrl
        var redirects = 0
        var retriedAfterRangeReset = false
        while (true) {
            if (transfer.cancelled) return DownloadOutcome.Cancelled
            if (!UpdateUrlPolicy.isAllowedHttpsUrl(current)) {
                return DownloadOutcome.Failed(InstallError.BLOCKED_URL, "APK URL is not an allowlisted HTTPS URL")
            }
            val existingOffset = if (partFile.isFile && partFile.length() in 1L until manifest.size) partFile.length() else 0L
            val connection = try {
                URL(current).openConnection() as? HttpURLConnection
            } catch (e: IOException) {
                return DownloadOutcome.Failed(InstallError.NETWORK, e.javaClass.simpleName)
            } catch (e: RuntimeException) {
                return DownloadOutcome.Failed(InstallError.NETWORK, e.javaClass.simpleName)
            } ?: return DownloadOutcome.Failed(InstallError.BLOCKED_URL, "Unsupported URL protocol")
            try {
                if (!transfer.attach(connection)) return DownloadOutcome.Cancelled
                connection.instanceFollowRedirects = false
                connection.connectTimeout = UpdateChecker.TIMEOUT_MS
                connection.readTimeout = 20_000
                connection.useCaches = false
                connection.requestMethod = "GET"
                connection.setRequestProperty("Accept", "application/vnd.android.package-archive, application/octet-stream, */*")
                connection.setRequestProperty("Accept-Encoding", "identity")
                connection.setRequestProperty("User-Agent", USER_AGENT)
                if (existingOffset > 0L) {
                    connection.setRequestProperty("Range", "bytes=$existingOffset-")
                }
                val status = try {
                    connection.responseCode
                } catch (e: SocketTimeoutException) {
                    return DownloadOutcome.Failed(InstallError.TIMEOUT, e.javaClass.simpleName)
                } catch (e: IOException) {
                    return if (transfer.cancelled) DownloadOutcome.Cancelled else DownloadOutcome.Failed(InstallError.NETWORK, e.javaClass.simpleName)
                }
                if (status in 300..399) {
                    val location = connection.getHeaderField("Location")
                    if (location.isNullOrBlank()) {
                        return DownloadOutcome.Failed(InstallError.HTTP, "HTTP $status without Location")
                    }
                    val next = UpdateUrlPolicy.resolveRedirect(current, location)
                        ?: return DownloadOutcome.Failed(InstallError.BLOCKED_URL, "Malformed redirect Location")
                    if (!UpdateUrlPolicy.isAllowedHttpsUrl(next)) {
                        return DownloadOutcome.Failed(InstallError.BLOCKED_URL, "Redirect target is not an allowlisted HTTPS URL")
                    }
                    redirects++
                    if (redirects > UpdateChecker.MAX_REDIRECTS) {
                        return DownloadOutcome.Failed(InstallError.TOO_MANY_REDIRECTS, "More than ${UpdateChecker.MAX_REDIRECTS} redirects")
                    }
                    current = next
                    continue
                }
                if (status == 416 && existingOffset > 0L && !retriedAfterRangeReset) {
                    synchronized(transfer) {
                        if (transfer.cancelled) return DownloadOutcome.Cancelled
                        partFile.delete()
                    }
                    retriedAfterRangeReset = true
                    continue
                }
                return streamHttpResponseToPart(
                    connection = connection,
                    status = status,
                    requestedOffset = existingOffset,
                    manifest = manifest,
                    partFile = partFile,
                    transfer = transfer,
                    reportBytes = reportBytes,
                )
            } finally {
                transfer.detach(connection)
                connection.disconnect()
            }
        }
    }

    private fun streamHttpResponseToPart(
        connection: HttpURLConnection,
        status: Int,
        requestedOffset: Long,
        manifest: UpdateManifest,
        partFile: File,
        transfer: UpdateTransfer,
        reportBytes: (Long, Long) -> Unit,
    ): DownloadOutcome {
        if (status != 200 && status != 206) {
            return DownloadOutcome.Failed(InstallError.HTTP, "HTTP $status")
        }
        val declared = connection.contentLengthLong
        if (declared > UpdateManifest.MAX_APK_BYTES) {
            return DownloadOutcome.Failed(InstallError.TOO_LARGE, "APK Content-Length $declared exceeds 160 MiB limit")
        }
        val decision = HttpRangePolicy.decide(
            statusCode = status,
            requestedOffset = requestedOffset,
            expectedTotalSize = manifest.size,
            contentRangeHeader = connection.getHeaderField("Content-Range"),
            declaredContentLength = declared,
        ) ?: return DownloadOutcome.Failed(
            InstallError.SIZE_MISMATCH,
            "Unexpected HTTP $status range/length for expected size ${manifest.size}",
        )
        return try {
            connection.inputStream.use { input ->
                // A canceled connection may still return a response after retry has opened its file.
                val stream = synchronized(transfer) {
                    if (transfer.cancelled) return DownloadOutcome.Cancelled
                    FileOutputStream(partFile, decision.append)
                }
                stream.use { output ->
                    val buffer = ByteArray(64 * 1024)
                    var total = decision.startOffset
                    reportBytes(total, manifest.size)
                    while (true) {
                        if (transfer.cancelled) {
                            return DownloadOutcome.Cancelled
                        }
                        val count = input.read(buffer)
                        if (transfer.cancelled) return DownloadOutcome.Cancelled
                        if (count < 0) break
                        total += count.toLong()
                        if (total > UpdateManifest.MAX_APK_BYTES) {
                            return DownloadOutcome.Failed(InstallError.TOO_LARGE, "APK exceeds 160 MiB limit")
                        }
                        if (total > manifest.size) {
                            return DownloadOutcome.Failed(InstallError.SIZE_MISMATCH, "APK exceeds manifest size ${manifest.size}")
                        }
                        output.write(buffer, 0, count)
                        reportBytes(total, manifest.size)
                    }
                    output.flush()
                    try {
                        output.fd.sync()
                    } catch (_: IOException) {
                        // Best-effort durability; the subsequent hash check still reads what was written.
                    }
                    if (total != manifest.size) {
                        return DownloadOutcome.Failed(InstallError.SIZE_MISMATCH, "Downloaded $total bytes, expected ${manifest.size}")
                    }
                }
            }
            reportBytes(manifest.size, manifest.size)
            DownloadOutcome.Done
        } catch (e: SocketTimeoutException) {
            if (transfer.cancelled) DownloadOutcome.Cancelled else DownloadOutcome.Failed(InstallError.TIMEOUT, e.javaClass.simpleName)
        } catch (e: IOException) {
            if (transfer.cancelled) DownloadOutcome.Cancelled else DownloadOutcome.Failed(InstallError.NETWORK, e.javaClass.simpleName)
        }
    }

    private fun readInstalledSignerSha256(): String? {
        val packageManager = appContext.packageManager
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                val info = packageManager.getPackageInfo(appContext.packageName, PackageManager.GET_SIGNING_CERTIFICATES)
                val signingInfo = info.signingInfo
                val current = signingInfo?.apkContentsSigners?.firstOrNull()
                if (current != null) return sha256Hex(current.toByteArray())
                val legacy = signingInfo?.signingCertificateHistory?.firstOrNull()
                if (legacy != null) return sha256Hex(legacy.toByteArray())
                @Suppress("DEPRECATION")
                val fallback = packageManager.getPackageInfo(appContext.packageName, PackageManager.GET_SIGNATURES).signatures
                @Suppress("DEPRECATION")
                fallback?.firstOrNull()?.let { sha256Hex(it.toByteArray()) }
            } else {
                @Suppress("DEPRECATION")
                val info = packageManager.getPackageInfo(appContext.packageName, PackageManager.GET_SIGNATURES)
                @Suppress("DEPRECATION")
                info.signatures?.firstOrNull()?.let { sha256Hex(it.toByteArray()) }
            }
        } catch (_: PackageManager.NameNotFoundException) {
            null
        } catch (_: RuntimeException) {
            null
        }
    }

    private fun readArchiveSignerSha256(apkFile: File): String? {
        val packageManager = appContext.packageManager
        val path = apkFile.absolutePath
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                val info = packageManager.getPackageArchiveInfo(path, PackageManager.GET_SIGNING_CERTIFICATES)
                    ?: return null
                // getPackageArchiveInfo reads signing data relative to the archive source directory; keep
                // both archive source dir fields pinned to the downloaded file before inspecting signers.
                info.applicationInfo?.let { appInfo ->
                    appInfo.sourceDir = path
                    appInfo.publicSourceDir = path
                }
                val signers = info.signingInfo?.apkContentsSigners
                if (signers != null && signers.isNotEmpty()) {
                    return sha256Hex(signers[0].toByteArray())
                }
                // Defensive fallback for vendor PackageManager builds that omit signingInfo for archives.
                @Suppress("DEPRECATION")
                val legacy = packageManager.getPackageArchiveInfo(path, PackageManager.GET_SIGNATURES)
                @Suppress("DEPRECATION")
                legacy?.signatures?.firstOrNull()?.let { sha256Hex(it.toByteArray()) }
            } else {
                @Suppress("DEPRECATION")
                val info = packageManager.getPackageArchiveInfo(path, PackageManager.GET_SIGNATURES) ?: return null
                info.applicationInfo?.let { appInfo ->
                    appInfo.sourceDir = path
                    appInfo.publicSourceDir = path
                }
                @Suppress("DEPRECATION")
                info.signatures?.firstOrNull()?.let { sha256Hex(it.toByteArray()) }
            }
        } catch (_: RuntimeException) {
            null
        }
    }

    private sealed interface DownloadOutcome {
        data object Done : DownloadOutcome
        data object Cancelled : DownloadOutcome
        data class Failed(val code: InstallError, val detail: String?) : DownloadOutcome
    }

    companion object {
        const val UPDATES_DIR_NAME = "updates"
        const val APK_MIME_TYPE = "application/vnd.android.package-archive"
        private const val USER_AGENT = "dsh-carry-android"

        fun cleanupAllStaleUpdates(context: Context) {
            val app = context.applicationContext ?: context
            ApkInstallPolicy.cleanupStaleApks(
                directories = listOf(
                    File(app.filesDir, UPDATES_DIR_NAME),
                    File(app.cacheDir, UPDATES_DIR_NAME),
                ),
            )
        }

        private val HEX_DIGITS = "0123456789abcdef".toCharArray()

        private fun toHex(bytes: ByteArray): String {
            val chars = CharArray(bytes.size * 2)
            for (i in bytes.indices) {
                val value = bytes[i].toInt() and 0xff
                chars[i * 2] = HEX_DIGITS[value ushr 4]
                chars[i * 2 + 1] = HEX_DIGITS[value and 0x0f]
            }
            return String(chars)
        }

        internal fun sha256Hex(bytes: ByteArray): String =
            toHex(MessageDigest.getInstance("SHA-256").digest(bytes))

        internal fun sha256Hex(file: File): String {
            val digest = MessageDigest.getInstance("SHA-256")
            file.inputStream().use { input ->
                val buffer = ByteArray(64 * 1024)
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    if (count > 0) digest.update(buffer, 0, count)
                }
            }
            return toHex(digest.digest())
        }

        private fun constantTimeEquals(a: String, b: String): Boolean =
            MessageDigest.isEqual(a.toByteArray(Charsets.UTF_8), b.toByteArray(Charsets.UTF_8))
    }
}
