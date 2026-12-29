package com.winlin926.dshcarry.ui

import android.app.DownloadManager
import android.net.Uri
import android.os.Environment
import android.webkit.URLUtil
import android.widget.Toast
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.engine.GeckoRuntimeHolder
import com.winlin926.dshcarry.net.HostUrlPolicy
import java.net.URI
import java.util.Locale

/** Rewrites a same-origin download URL to [activeOrigin] after a live route switch and strips its fragment. */
internal fun resolveDownloadUrl(url: String, expectedOrigin: String, activeOrigin: String): String? {
    if (!HostUrlPolicy.sameOrigin(url, expectedOrigin)) return null
    val targetOrigin = HostUrlPolicy.normalizeHostOrigin(activeOrigin) ?: expectedOrigin
    val parsed = runCatching { URI(url.substringBefore('#')) }.getOrNull() ?: return null
    val path = parsed.rawPath.orEmpty()
    val query = parsed.rawQuery?.let { "?$it" }.orEmpty()
    return "$targetOrigin$path$query"
}

internal fun SessionWebViewActivity.downloadAttachment(
    url: String, userAgent: String?, contentDisposition: String?, mimetype: String?,
    openInBrowser: (Uri) -> Unit,
) {
    val uri = Uri.parse(url)
    val scheme = uri.scheme?.lowercase(Locale.ROOT)
    if (scheme != "http" && scheme != "https") {
        Toast.makeText(this, getString(R.string.session_toast_download_blocked), Toast.LENGTH_SHORT).show()
        return
    }
    if (HostUrlPolicy.normalizeHostOrigin(url) == null) {
        Toast.makeText(this, getString(R.string.session_toast_download_blocked), Toast.LENGTH_SHORT).show()
        return
    }
    val resolved = resolveDownloadUrl(url, expectedOrigin, activeOrigin)
    if (resolved == null) {
        // Cross-origin downloads leave the app: no app cookies are attached by us.
        openInBrowser(uri)
        return
    }
    val fileName = safeFileName(URLUtil.guessFileName(resolved, contentDisposition, mimetype))
    val cleanUri = Uri.parse(resolved)
    val appContext = applicationContext
    val description = getString(R.string.session_download_description)
    // Fetch engine cookies off the main thread (GeckoView reads HttpOnly cookies via WebExtension).
    Thread({
        val cookie = GeckoRuntimeHolder.getCookieHeader(resolved)
        runOnUiThread {
            if (isDestroyed || isFinishing) return@runOnUiThread
            val request = DownloadManager.Request(cleanUri)
                .setMimeType(mimetype)
                .setTitle(fileName)
                .setDescription(description)
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalFilesDir(appContext, Environment.DIRECTORY_DOWNLOADS, fileName)
                .setAllowedOverMetered(true)
                .setAllowedOverRoaming(false)
            if (!userAgent.isNullOrBlank()) request.addRequestHeader("User-Agent", userAgent)
            if (!cookie.isNullOrBlank()) request.addRequestHeader("Cookie", cookie)
            try {
                val manager = getSystemService(android.content.Context.DOWNLOAD_SERVICE) as DownloadManager
                manager.enqueue(request)
            } catch (_: Exception) {
                Toast.makeText(this, getString(R.string.session_toast_download_failed), Toast.LENGTH_SHORT).show()
            }
        }
    }, "dsh-download").apply { isDaemon = true }.start()
}

private fun safeFileName(raw: String): String {
    val cleaned = buildString {
        for (c in raw) {
            val unsafe = c == '\\' || c == '/' || c == ':' || c == '*' || c == '?' || c == '"' || c == '<' || c == '>' || c == '|' || c.isISOControl()
            append(if (unsafe) '_' else c)
        }
    }.trim().trim('.').take(120)
    return cleaned.ifEmpty { "download.bin" }
}
