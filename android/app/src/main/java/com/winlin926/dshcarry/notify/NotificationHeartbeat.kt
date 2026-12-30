package com.winlin926.dshcarry.notify

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.asExecutor
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicReference

internal sealed interface HeartbeatResult {
    data class Success(val snapshot: AttentionTracker.Snapshot, val revision: Long?) : HeartbeatResult
    data object Revoked : HeartbeatResult
    data object SessionRequired : HeartbeatResult
    data object Failure : HeartbeatResult
}

/** One authenticated request. Legacy gateways ignore since and reply immediately without a revision. */
internal class NotificationHeartbeat {
    private val active = AtomicReference<HttpURLConnection?>()
    @Volatile private var cancelled = false

    fun cancel() {
        cancelled = true
        val connection = active.getAndSet(null) ?: return
        Dispatchers.IO.asExecutor().execute { runCatching { connection.disconnect() } }
    }

    fun execute(origin: String, cookie: String, visible: Boolean, since: Long?): HeartbeatResult {
        return try {
            val url = URL(origin + MANAGE_PATH)
            val connection = url.openConnection() as? HttpURLConnection ?: return HeartbeatResult.Failure
            active.set(connection)
            if (cancelled) return HeartbeatResult.Failure
            connection.requestMethod = "POST"
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.connectTimeout = REQUEST_TIMEOUT_MS
            connection.readTimeout = if (since == null) REQUEST_TIMEOUT_MS else 60_000
            connection.doOutput = true
            connection.doInput = true
            connection.setRequestProperty("Content-Type", "application/json")
            connection.setRequestProperty("Accept", "application/json")
            connection.setRequestProperty("Origin", origin)
            connection.setRequestProperty("Cookie", cookie)
            val body = """{"action":"pushHeartbeat","visible":$visible,"since":${since ?: -1}}""".toByteArray()
            connection.setFixedLengthStreamingMode(body.size)
            connection.outputStream.use { it.write(body) }
            val code = connection.responseCode
            if (NotificationPollPolicy.explicitlyRevoked(code, connection.getHeaderField("X-DSH-Access"))) {
                HeartbeatResult.Revoked
            } else if (code == HttpURLConnection.HTTP_OK) {
                val text = readLimited(connection.inputStream) ?: return HeartbeatResult.Failure
                parseSnapshot(text) ?: HeartbeatResult.Failure
            } else {
                // 401, 404, 429, 5xx and redirects are ordinary failures: back off and retry.
                HeartbeatResult.Failure
            }
        } catch (_: Exception) {
            // Network/TLS failures retry with backoff. Deliberately no logging of URLs, cookies or bodies.
            HeartbeatResult.Failure
        } finally {
            active.getAndSet(null)?.disconnect()
        }
    }

    private fun readLimited(input: InputStream): String? {
        return try {
            input.use { stream ->
                val out = ByteArrayOutputStream()
                val buffer = ByteArray(4096)
                while (true) {
                    val read = stream.read(buffer)
                    if (read < 0) break
                    if (out.size() + read > MAX_RESPONSE_BYTES) return null
                    out.write(buffer, 0, read)
                }
                out.toByteArray().toString(Charsets.UTF_8)
            }
        } catch (_: Exception) {
            null
        }
    }

    internal fun parseSnapshot(text: String): HeartbeatResult.Success? {
        return try {
            val root = JSONObject(text)
            if (!root.optBoolean("ok", false)) return null
            val pending = root.optJSONObject("pendingAttention") ?: return null
            val approvals = pending.optInt("approvals", 0)
            val questions = pending.optInt("questions", 0)
            val endedAt = when (val raw = pending.opt("lastTurnEndedAt")) {
                is Number -> raw.toLong()
                is String -> raw.toLongOrNull()
                else -> null
            }
            val kind = pending.optString("lastTurnEndKind", "").takeIf { it.isNotBlank() }
            HeartbeatResult.Success(AttentionTracker.Snapshot(approvals, questions, endedAt, kind),
                (root.opt("revision") as? Number)?.toLong())
        } catch (_: Exception) {
            null
        }
    }

    private companion object {
        const val MANAGE_PATH = "/api/dsh-remote-connect/manage"
        const val REQUEST_TIMEOUT_MS = 5_000
        const val MAX_RESPONSE_BYTES = 64 * 1024
    }
}
