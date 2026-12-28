package com.winlin926.dshcarry.engine

import android.content.ContentValues
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.webkit.URLUtil
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import com.winlin926.dshcarry.R
import java.io.InputStream

/** A blob exists only in Gecko. Stream its response once, without an HTTP retry or a cookie. */
internal class BlobDownloads(private val activity: ComponentActivity) {
    private data class FileBody(val name: String, val type: String, val input: InputStream)
    private var pending: FileBody? = null
    private val picker = activity.registerForActivityResult(ActivityResultContracts.CreateDocument("*/*")) { uri ->
        val file = pending ?: return@registerForActivityResult
        pending = null
        if (uri != null) save(file, uri) else runCatching { file.input.close() }
    }

    fun accept(input: InputStream?, disposition: String?, type: String?, suggestedName: String?) {
        if (input == null || pending != null || activity.isDestroyed || activity.isFinishing) {
            runCatching { input?.close() }
            if (!activity.isDestroyed) Toast.makeText(activity, R.string.session_toast_download_failed, Toast.LENGTH_SHORT).show()
            return
        }
        val raw = suggestedName ?: URLUtil.guessFileName("download", disposition, type)
        val name = raw.map { if (it.isISOControl() || it in "\\/:*?\"<>|") '_' else it }
            .joinToString("").trim().trim('.').take(120).ifBlank { "download.bin" }
        val file = FileBody(name, type ?: "application/octet-stream", input)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            save(file, null)
        } else {
            pending = file
            runCatching { picker.launch(name) }.onFailure {
                close()
                Toast.makeText(activity, R.string.session_toast_download_failed, Toast.LENGTH_SHORT).show()
            }
        }
    }

    private fun save(file: FileBody, selected: Uri?) {
        val context = activity.applicationContext
        val resolver = context.contentResolver
        Thread({
            var created: Uri? = null
            val ok = runCatching {
                file.input.use { input ->
                    val uri = selected ?: if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        val values = ContentValues().apply {
                            put(MediaStore.Downloads.DISPLAY_NAME, file.name)
                            put(MediaStore.Downloads.MIME_TYPE, file.type)
                            put(MediaStore.Downloads.IS_PENDING, 1)
                        }
                        checkNotNull(resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)).also { created = it }
                    } else error("Missing save destination")
                    checkNotNull(resolver.openOutputStream(uri)).use { output ->
                        val buffer = ByteArray(64 * 1024)
                        var total = 0L
                        while (true) {
                            val count = input.read(buffer)
                            if (count < 0) break
                            total += count
                            check(total <= 48L * 1024 * 1024)
                            output.write(buffer, 0, count)
                        }
                    }
                    if (selected == null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        val values = ContentValues().apply { put(MediaStore.Downloads.IS_PENDING, 0) }
                        check(resolver.update(uri, values, null, null) == 1)
                    }
                }
            }.isSuccess
            if (!ok) created?.let { uri -> runCatching { resolver.delete(uri, null, null) } }
            // Direct saves bypass both the document picker and DownloadManager notifications.
            if (!ok || selected == null) activity.runOnUiThread {
                val message = if (ok) R.string.session_download_saved else R.string.session_toast_download_failed
                Toast.makeText(context, message, Toast.LENGTH_SHORT).show()
            }
        }, "dsh-save-attachment").apply { isDaemon = true }.start()
    }

    fun close() {
        val file = pending ?: return
        pending = null
        runCatching { file.input.close() }
    }
}
