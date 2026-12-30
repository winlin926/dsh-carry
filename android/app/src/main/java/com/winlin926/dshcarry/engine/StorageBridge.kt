package com.winlin926.dshcarry.engine

import android.content.Context
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException

/** Only the built-in background port may reply. All port operations run on the main thread. */
internal object StorageBridge {
    private val requests = mutableMapOf<Int, CompletableDeferred<JSONObject>>()
    private var serial = 0

    fun disconnected() {
        requests.values.toList().forEach { it.completeExceptionally(IOException("Storage port closed")) }
    }

    fun complete(message: JSONObject) {
        requests[message.optInt("id")]?.complete(message)
    }

    suspend fun manage(
        context: Context, origins: Set<String>, targets: Set<String> = emptySet(),
        web: Boolean = false, offline: Boolean = false, shared: Boolean = false,
    ): JSONObject = withContext(Dispatchers.Main.immediate) {
        withTimeout(15_000L) {
            if (!GeckoRuntimeHolder.isBridgeReady()) {
                val installed = CompletableDeferred<Boolean>()
                GeckoRuntimeHolder.ensureBridgeExtension(context) { installed.complete(it != null) }
                if (!installed.await()) throw IOException("Storage extension unavailable")
            }
            val port = GeckoRuntimeHolder.awaitBridgePort()
            val id = ++serial
            val result = CompletableDeferred<JSONObject>()
            requests[id] = result
            try {
                port.postMessage(JSONObject().put("type", "storage").put("id", id)
                    .put("origins", JSONArray(origins)).put("targets", JSONArray(targets))
                    .put("web", web).put("offline", offline).put("shared", shared))
                result.await().also { if (!it.optBoolean("ok")) throw IOException("Storage request failed") }
            } finally {
                requests.remove(id)
            }
        }
    }
}
