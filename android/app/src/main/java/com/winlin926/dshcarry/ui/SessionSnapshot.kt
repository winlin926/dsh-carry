package com.winlin926.dshcarry.ui

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Build
import android.os.Handler
import android.os.SystemClock
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.winlin926.dshcarry.engine.GeckoSessionEngine
import com.winlin926.dshcarry.engine.LaunchTiming
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.KeyStore
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.asExecutor
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlin.math.min
import kotlin.math.roundToInt
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject

internal data class SnapshotMetadata(
    val themeDark: Boolean,
    val portrait: Boolean,
    val capturedAtMs: Long,
)

internal class SavedFrame(
    private val hostId: String, private val generation: Long,
    private val width: Int, private val height: Int,
    private val meta: SnapshotMetadata, private val digest: ByteArray,
) {
    fun matches(host: String, current: Long, w: Int, h: Int, next: SnapshotMetadata, pixels: ByteArray) =
        hostId == host && generation == current && width == w && height == h &&
            SessionSnapshotPolicy.isValid(meta, next.themeDark, next.portrait, next.capturedAtMs) &&
            digest.contentEquals(pixels)
}

/** Pure metadata, scaling, framing, and validation rules for JVM unit tests. */
internal object SessionSnapshotPolicy {
    const val TTL_MS = 24L * 60 * 60 * 1_000L
    const val MAX_FUTURE_SKEW_MS = 60_000L
    const val MAX_SCALE = 0.6f
    const val MAX_EDGE_PX = 960
    const val WEBP_QUALITY = 82
    private const val MAX_META_BYTES = 2_048

    fun isValid(
        meta: SnapshotMetadata,
        expectedDark: Boolean,
        expectedPortrait: Boolean,
        nowMs: Long = System.currentTimeMillis(),
    ): Boolean {
        if (meta.themeDark != expectedDark || meta.portrait != expectedPortrait) return false
        if (meta.capturedAtMs <= 0L) return false
        if (meta.capturedAtMs > nowMs + MAX_FUTURE_SKEW_MS) return false
        return nowMs - meta.capturedAtMs <= TTL_MS
    }

    fun targetDimensions(srcWidth: Int, srcHeight: Int): Pair<Int, Int> {
        if (srcWidth <= 0 || srcHeight <= 0) return 0 to 0
        val longest = maxOf(srcWidth, srcHeight).toFloat()
        val scale = min(MAX_SCALE, MAX_EDGE_PX / longest).coerceAtMost(1f)
        val width = (srcWidth * scale).roundToInt().coerceAtLeast(1)
        val height = (srcHeight * scale).roundToInt().coerceAtLeast(1)
        return width to height
    }

    fun safeFileName(hostId: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(hostId.toByteArray(Charsets.UTF_8))
        val hex = StringBuilder(32)
        for (i in 0 until 16) {
            val b = digest[i].toInt() and 0xFF
            hex.append(HEX_CHARS[b ushr 4]).append(HEX_CHARS[b and 0x0F])
        }
        return "$hex.bin"
    }

    fun encodePayload(meta: SnapshotMetadata, imageBytes: ByteArray): ByteArray {
        val metaBytes = JSONObject()
            .put("themeDark", meta.themeDark)
            .put("portrait", meta.portrait)
            .put("capturedAtMs", meta.capturedAtMs)
            .toString()
            .toByteArray(Charsets.UTF_8)
        return ByteBuffer.allocate(4 + metaBytes.size + imageBytes.size)
            .putInt(metaBytes.size)
            .put(metaBytes)
            .put(imageBytes)
            .array()
    }

    fun decodePayload(plain: ByteArray): Pair<SnapshotMetadata, ByteArray>? {
        if (plain.size < 8) return null
        val metaLen = ByteBuffer.wrap(plain, 0, 4).int
        if (metaLen <= 0 || metaLen > MAX_META_BYTES || 4 + metaLen >= plain.size) return null
        val json = runCatching { JSONObject(String(plain, 4, metaLen, Charsets.UTF_8)) }.getOrNull() ?: return null
        if (!json.has("themeDark") || !json.has("portrait") || !json.has("capturedAtMs")) return null
        val meta = SnapshotMetadata(
            themeDark = json.optBoolean("themeDark"),
            portrait = json.optBoolean("portrait"),
            capturedAtMs = json.optLong("capturedAtMs", -1L),
        )
        val image = plain.copyOfRange(4 + metaLen, plain.size)
        return meta to image
    }

    private const val HEX_CHARS = "0123456789abcdef"
}

/**
 * Encrypted, device-local last-frame continuity cache stored under `noBackupFilesDir`.
 * Uses AndroidKeyStore AES-GCM with hostId AAD and atomic file replacement.
 */
internal object SessionSnapshot {
    private const val KEY_ALIAS = "dsh-carry-snapshot-v1"
    private const val DIR_NAME = "session_snapshots"
    private const val FORMAT_VERSION: Byte = 1
    private const val IV_BYTES = 12
    private const val TAG_BITS = 128

    private val hostGenerations = ConcurrentHashMap<String, Long>()
    private val ioExecutor = Dispatchers.IO.limitedParallelism(1).asExecutor()
    private var saved: SavedFrame? = null

    fun hasSnapshot(context: Context, hostId: String): Boolean {
        if (hostId.isBlank()) return false
        return snapshotFile(context, hostId).isFile
    }

    /** IO thread only. Returns null and deletes stale/corrupt files on any mismatch or error. */
    fun load(
        context: Context,
        hostId: String,
        expectedDark: Boolean,
        expectedPortrait: Boolean,
    ): Bitmap? {
        if (hostId.isBlank()) return null
        val file = snapshotFile(context, hostId)
        if (!file.isFile) return null
        val bitmap = runCatching {
            val raw = file.readBytes()
            if (raw.size <= 1 + IV_BYTES + 16 || raw[0] != FORMAT_VERSION) return@runCatching null
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(TAG_BITS, raw, 1, IV_BYTES))
            cipher.updateAAD(aad(hostId))
            val plain = cipher.doFinal(raw, 1 + IV_BYTES, raw.size - 1 - IV_BYTES)
            val (meta, imageBytes) = SessionSnapshotPolicy.decodePayload(plain) ?: return@runCatching null
            if (!SessionSnapshotPolicy.isValid(meta, expectedDark, expectedPortrait)) return@runCatching null
            BitmapFactory.decodeByteArray(imageBytes, 0, imageBytes.size)
        }.getOrNull()
        if (bitmap == null) {
            runCatching { file.delete() }
        }
        return bitmap
    }

    /** Hash the scaled pixels in strips, without retaining another frame or skipping small edits. */
    private fun pixelDigest(bitmap: Bitmap): ByteArray? {
        if (bitmap.config == Bitmap.Config.HARDWARE) return null
        val hash = MessageDigest.getInstance("SHA-256")
        val width = bitmap.width
        val pixels = IntArray(width * 16)
        val buffer = ByteBuffer.allocate(pixels.size * Int.SIZE_BYTES).order(ByteOrder.nativeOrder())
        val ints = buffer.asIntBuffer()
        for (y in 0 until bitmap.height step 16) {
            val rows = min(16, bitmap.height - y)
            bitmap.getPixels(pixels, 0, width, 0, y, width, rows)
            ints.rewind()
            ints.put(pixels, 0, width * rows)
            hash.update(buffer.array(), 0, width * rows * Int.SIZE_BYTES)
        }
        return hash.digest()
    }

    /** Serialize writes on the shared I/O pool and recycle frames even on a cache hit. */
    fun saveAsync(
        context: Context,
        hostId: String,
        startHost: Long,
        bitmap: Bitmap,
        themeDark: Boolean,
        portrait: Boolean,
    ) {
        if (hostId.isBlank() || bitmap.isRecycled) {
            if (!bitmap.isRecycled) bitmap.recycle()
            return
        }
        val appContext = context.applicationContext ?: context
        ioExecutor.execute {
            var scaled: Bitmap? = null
            try {
                if (isSuperseded(hostId, startHost)) return@execute
                val (targetW, targetH) = SessionSnapshotPolicy.targetDimensions(bitmap.width, bitmap.height)
                if (targetW <= 0 || targetH <= 0) return@execute
                val toEncode = if (targetW != bitmap.width || targetH != bitmap.height) {
                    Bitmap.createScaledBitmap(bitmap, targetW, targetH, true).also { scaled = it }
                } else {
                    bitmap
                }
                val target = snapshotFile(appContext, hostId)
                val digest = pixelDigest(toEncode)
                val meta = SnapshotMetadata(themeDark, portrait, System.currentTimeMillis())
                if (digest != null && saved?.matches(hostId, startHost, targetW, targetH, meta, digest) == true &&
                    target.isFile) return@execute
                val encoded = ByteArrayOutputStream().use { out ->
                    if (!toEncode.compress(webpFormat(), SessionSnapshotPolicy.WEBP_QUALITY, out)) return@execute
                    out.toByteArray()
                }
                if (encoded.isEmpty() || isSuperseded(hostId, startHost)) return@execute
                val plain = SessionSnapshotPolicy.encodePayload(meta, encoded)
                val cipher = Cipher.getInstance("AES/GCM/NoPadding")
                cipher.init(Cipher.ENCRYPT_MODE, key())
                cipher.updateAAD(aad(hostId))
                val sealed = cipher.doFinal(plain)
                val iv = cipher.iv
                if (iv.size != IV_BYTES || isSuperseded(hostId, startHost)) return@execute

                val dir = snapshotDir(appContext)
                if (!dir.isDirectory && !dir.mkdirs()) return@execute
                val temp = File(dir, "${target.name}.tmp")
                temp.outputStream().use { out ->
                    out.write(FORMAT_VERSION.toInt())
                    out.write(iv)
                    out.write(sealed)
                    out.flush()
                }
                synchronized(hostGenerations) {
                    if (isSuperseded(hostId, startHost) || !temp.renameTo(target)) {
                        temp.delete()
                    } else {
                        saved = digest?.let { SavedFrame(hostId, startHost, targetW, targetH, meta, it) }
                    }
                }
            } catch (_: Throwable) {
                // Best-effort visual continuity cache; ignore storage/keystore errors cleanly.
            } finally {
                if (scaled != null && scaled !== bitmap && !scaled!!.isRecycled) scaled!!.recycle()
                if (!bitmap.isRecycled) bitmap.recycle()
            }
        }
    }

    fun bytes(context: Context, hostId: String): Long = snapshotFile(context, hostId).length()

    fun generation(hostId: String) = hostGenerations[hostId] ?: 0L

    fun delete(context: Context, hostId: String): Boolean = synchronized(hostGenerations) {
        // A pending save cannot publish a frame after deletion. Only the writer owns its temp file.
        hostGenerations[hostId] = generation(hostId) + 1L
        val file = snapshotFile(context, hostId)
        !file.exists() || file.delete()
    }

    private fun isSuperseded(hostId: String, startHost: Long) = generation(hostId) != startHost

    private fun snapshotDir(context: Context): File =
        File(context.applicationContext.noBackupFilesDir, DIR_NAME)

    private fun snapshotFile(context: Context, hostId: String): File =
        File(snapshotDir(context), SessionSnapshotPolicy.safeFileName(hostId))

    private fun aad(hostId: String): ByteArray = "$KEY_ALIAS\n$hostId".toByteArray(Charsets.UTF_8)

    private fun webpFormat(): Bitmap.CompressFormat =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            Bitmap.CompressFormat.WEBP_LOSSY
        } else {
            @Suppress("DEPRECATION")
            Bitmap.CompressFormat.WEBP
        }

    @Synchronized
    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(
                KeyGenParameterSpec.Builder(
                    KEY_ALIAS,
                    KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
                )
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .build(),
            )
            generateKey()
        }
    }
}

internal sealed interface SnapshotCoverState {
    data object Loading : SnapshotCoverState
    data class Ready(val bitmap: Bitmap, val dark: Boolean, val portrait: Boolean) : SnapshotCoverState
    data object None : SnapshotCoverState
}

/**
 * Owns the encrypted last-frame cover & capture lifecycle (async decode with cap, 5s safety
 * fallback, 150ms cross-fade state, config invalidation, and debounced/leave capture).
 */
internal class SessionSnapshotController(
    private val appContext: Context,
    private val mainHandler: Handler,
    private val scope: CoroutineScope,
    private val currentDark: () -> Boolean,
    private val currentPortrait: () -> Boolean,
    private val isAlive: () -> Boolean,
    private val isLoading: () -> Boolean,
    private val isReadyDocumentOnly: () -> Boolean,
    private val onSafetyReveal: () -> Unit,
    private val onCoverSettled: () -> Unit,
) {
    var cover by mutableStateOf<SnapshotCoverState>(SnapshotCoverState.None)
        private set
    var fading by mutableStateOf<Bitmap?>(null)
        private set
    private var lastCaptureAtMs = 0L

    val isLoadingCover: Boolean get() = cover is SnapshotCoverState.Loading
    val hasActiveCover: Boolean get() = cover !is SnapshotCoverState.None

    private var idleCaptureAction: (() -> Unit)? = null
    private val idleRunnable = Runnable { idleCaptureAction?.invoke() }
    private val safetyRunnable = Runnable {
        if (!isAlive() || !isLoading() || cover is SnapshotCoverState.None) return@Runnable
        LaunchTiming.mark("snapshot_safety_fallback")
        if (isReadyDocumentOnly()) onSafetyReveal() else cover = SnapshotCoverState.None
    }

    fun beginLoad(hostId: String) {
        if (!SessionSnapshot.hasSnapshot(appContext, hostId)) return
        val dark = currentDark()
        val portrait = currentPortrait()
        cover = SnapshotCoverState.Loading
        mainHandler.removeCallbacks(safetyRunnable)
        mainHandler.postDelayed(safetyRunnable, SNAPSHOT_SAFETY_MS)
        scope.launch(Dispatchers.Main.immediate) {
            val bitmap = withTimeoutOrNull(SNAPSHOT_LOAD_CAP_MS) {
                withContext(Dispatchers.IO) {
                    SessionSnapshot.load(appContext, hostId, dark, portrait)
                }
            }
            if (!isAlive()) {
                if (bitmap != null && !bitmap.isRecycled) bitmap.recycle()
                return@launch
            }
            if (cover is SnapshotCoverState.Loading) {
                if (bitmap != null && dark == currentDark() && portrait == currentPortrait()) {
                    LaunchTiming.mark("snapshot_cover_shown")
                    cover = SnapshotCoverState.Ready(bitmap, dark, portrait)
                } else {
                    if (bitmap != null && !bitmap.isRecycled) bitmap.recycle()
                    mainHandler.removeCallbacks(safetyRunnable)
                    cover = SnapshotCoverState.None
                }
            } else if (bitmap != null && !bitmap.isRecycled) {
                bitmap.recycle()
            }
            onCoverSettled()
        }
    }

    fun finishReveal(allowFade: Boolean) {
        mainHandler.removeCallbacks(safetyRunnable)
        val active = (cover as? SnapshotCoverState.Ready)?.bitmap
        cover = SnapshotCoverState.None
        fading = if (allowFade && active != null && isAlive()) active else null
    }

    fun onFadeComplete(bitmap: Bitmap) {
        if (fading === bitmap) fading = null
    }

    fun clearAll() {
        mainHandler.removeCallbacks(safetyRunnable)
        mainHandler.removeCallbacks(idleRunnable)
        cover = SnapshotCoverState.None
        fading = null
    }

    fun invalidateIfMismatched(dark: Boolean, portrait: Boolean) {
        val active = cover as? SnapshotCoverState.Ready ?: return
        if (active.dark != dark || active.portrait != portrait) {
            mainHandler.removeCallbacks(safetyRunnable)
            cover = SnapshotCoverState.None
            fading = null
        }
    }

    fun cancelIdleCapture() {
        mainHandler.removeCallbacks(idleRunnable)
    }

    fun scheduleIdleCapture(delayMs: Long, action: () -> Unit) {
        idleCaptureAction = action
        mainHandler.removeCallbacks(idleRunnable)
        if (isAlive()) mainHandler.postDelayed(idleRunnable, delayMs)
    }

    fun capture(
        immediate: Boolean,
        hostId: String,
        browser: GeckoSessionEngine,
        busy: Boolean,
        canCapture: () -> Boolean,
    ) {
        if (!canCapture()) return
        val now = SystemClock.elapsedRealtime()
        val cooldown = if (immediate) IMMEDIATE_COOLDOWN_MS else IDLE_COOLDOWN_MS
        if (now - lastCaptureAtMs < cooldown) return
        val dark = currentDark()
        val portrait = currentPortrait()
        val generation = SessionSnapshot.generation(hostId)
        fun captureNow() {
            browser.captureFrame { bitmap ->
                if (bitmap != null) {
                    SessionSnapshot.saveAsync(appContext, hostId, generation, bitmap, dark, portrait)
                }
            }
        }
        if (immediate) {
            lastCaptureAtMs = now
            captureNow()
        } else {
            if (busy || browser.hasPendingPageStateInspection) return
            browser.inspectPageStateWithModal(300L) { snapshot, modalOpen ->
                if (now <= lastCaptureAtMs || !canCapture() || snapshot == null || !snapshot.recognized || modalOpen) return@inspectPageStateWithModal
                lastCaptureAtMs = SystemClock.elapsedRealtime()
                captureNow()
            }
        }
    }

    companion object {
        internal const val SNAPSHOT_LOAD_CAP_MS = 280L
        internal const val SNAPSHOT_SAFETY_MS = 5_000L
        internal const val SNAPSHOT_FADE_MS = 150
        internal const val IDLE_INITIAL_MS = 1_500L
        internal const val IDLE_TOUCH_MS = 3_000L
        private const val IMMEDIATE_COOLDOWN_MS = 500L
        private const val IDLE_COOLDOWN_MS = 10_000L
    }
}
