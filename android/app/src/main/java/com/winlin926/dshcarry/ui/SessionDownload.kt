package com.winlin926.dshcarry.ui

import android.app.DownloadManager
import android.net.Uri
import android.os.Environment
import android.webkit.URLUtil
import android.widget.Toast
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.engine.BrowserEngineFactory
import com.winlin926.dshcarry.net.HostUrlPolicy
import java.util.Locale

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
    if (!HostUrlPolicy.sameOrigin(url, expectedOrigin)) {
        // Cross-origin downloads leave the app: no app cookies are attached by us.
        openInBrowser(uri)
        Toast.makeText(this, getString(R.string.session_toast_cross_origin_download), Toast.LENGTH_SHORT).show()
        return
    }
    val fileName = safeFileName(URLUtil.guessFileName(url, contentDisposition, mimetype))
    val cleanUri = uri.buildUpon().fragment(null).build()
    val appContext = applicationContext
    val description = getString(R.string.session_download_description)
    // Fetch engine cookies off the main thread (GeckoView reads HttpOnly cookies via WebExtension).
    Thread({
        val cookie = BrowserEngineFactory.cookieStore(appContext).getCookieHeader(url)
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
                Toast.makeText(this, getString(R.string.session_toast_download_started, fileName), Toast.LENGTH_SHORT).show()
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
