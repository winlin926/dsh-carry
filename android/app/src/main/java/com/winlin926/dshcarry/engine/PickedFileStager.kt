package com.winlin926.dshcarry.engine

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import java.io.File
import java.util.Locale
import java.util.UUID

internal object CachePreservationPolicy {
    val PRESERVED_CACHE_DIRS = setOf("apk_updates", PickedFileStager.STAGING_DIR)
}

/**
 * Materializes system-picker content URIs as app-private files before handing them to GeckoView.
 *
 * GeckoView's FilePrompt resolves only external-storage document URIs itself; gallery/media
 * providers such as com.android.providers.media.documents otherwise resolve to null and the
 * page receives a cancel event instead of the picked file.
 */
internal class PickedFileStager(context: Context) {
    private val appContext = context.applicationContext
    private val resolver = appContext.contentResolver
    private val root = File(appContext.cacheDir, STAGING_DIR)

    /** Blocking filesystem work; call from a worker thread. Returns only readable URIs. */
    fun stage(uris: List<Uri>): List<Uri> {
        val staged = ArrayList<Uri>(uris.size)
        var batch: File? = null
        var batchUsed = false
        try {
            pruneExpiredBatches()
            for (uri in uris) {
                when (uri.scheme?.lowercase(Locale.ROOT)) {
                    "file" -> staged += uri
                    "content" -> {
                        val directory = batch ?: createBatch()?.also { batch = it } ?: continue
                        val copy = copyContent(uri, directory) ?: continue
                        staged += Uri.fromFile(copy)
                        batchUsed = true
                    }
                }
            }
        } finally {
            if (!batchUsed) batch?.deleteRecursively()
        }
        return staged
    }

    private fun createBatch(): File? {
        if (!root.exists() && !root.mkdirs()) return null
        return File(root, UUID.randomUUID().toString()).takeIf { it.mkdirs() }
    }

    private fun pruneExpiredBatches() {
        val cutoff = System.currentTimeMillis() - STAGED_FILE_TTL_MS
        root.listFiles()?.forEach { entry ->
            if (entry.name == "camera") {
                entry.listFiles()?.forEach { if (it.lastModified() < cutoff) it.delete() }
            } else if (entry.lastModified() < cutoff) runCatching { entry.deleteRecursively() }
        }
    }

    private fun copyContent(uri: Uri, directory: File): File? {
        val name = sanitizeFileName(queryDisplayName(uri) ?: fallbackName(uri))
        val destination = stagingFile(directory, name) ?: return null
        return try {
            val input = resolver.openInputStream(uri) ?: return null
            input.use { source ->
                destination.outputStream().buffered().use { sink ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        if (Thread.currentThread().isInterrupted) throw java.io.InterruptedIOException()
                        val count = source.read(buffer)
                        if (count < 0) break
                        sink.write(buffer, 0, count)
                    }
                }
            }
            destination
        } catch (_: Exception) {
            destination.delete()
            null
        }
    }

    private fun queryDisplayName(uri: Uri): String? = runCatching {
        resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
            if (!cursor.moveToFirst()) return@use null
            val column = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
            if (column >= 0) cursor.getString(column) else null
        }
    }.getOrNull()

    private fun fallbackName(uri: Uri): String {
        val extension = runCatching {
            resolver.getType(uri)?.let { MimeTypeMap.getSingleton().getExtensionFromMimeType(it) }
        }.getOrNull()?.takeIf { it.isNotBlank() }
        return if (extension == null) "picked-file" else "picked-file.$extension"
    }

    companion object {
        // Different providers can return the same display name, even within a single selection.
        internal fun stagingFile(batch: File, name: String): File? {
            val item = File(batch, UUID.randomUUID().toString())
            return if (item.mkdir()) File(item, name) else null
        }

        internal const val STAGING_DIR = "picked-files"
        // ponytail: copies live until a later pick prunes them after 24h; tie cleanup to upload receipts if cache pressure matters.
        private const val STAGED_FILE_TTL_MS = 24 * 60 * 60 * 1000L
        private const val MAX_NAME_CHARS = 80

        /**
         * Keeps the original display name (including its extension, which Gecko uses for MIME
         * inference) while preventing path separators or control characters in cache entries.
         */
        internal fun sanitizeFileName(raw: String?): String {
            val cleaned = raw.orEmpty()
                .trim()
                .map { if (it == '/' || it == '\\' || it.isISOControl()) '_' else it }
                .joinToString("")
                .trim('.')
            val safe = cleaned.ifEmpty { "picked-file" }
            if (safe.length <= MAX_NAME_CHARS) return safe
            val dot = safe.lastIndexOf('.')
            val suffix = if (dot > 0 && safe.length - dot <= 16) safe.substring(dot) else ""
            return safe.take(MAX_NAME_CHARS - suffix.length) + suffix
        }
    }
}
