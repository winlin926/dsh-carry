package com.winlin926.dshcarry.net

import com.winlin926.dshcarry.data.HostStore
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.parseHostRoutes
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.nio.charset.StandardCharsets

/** Fetches public, non-secret discovery metadata. Never logs URLs, cookies, or response bodies. */
class DiscoveryClient(private val store: HostStore) {

    fun discover(rawOrigin: String, allowFingerprintChange: Boolean = false) {
        val origin = HostUrlPolicy.normalizeHostOrigin(rawOrigin) ?: return
        val host = store.findByOrigin(origin)?.takeIf { it.allows(origin) } ?: return
        val document = HttpProbeCall(origin, CONNECT_TIMEOUT_MS, READ_TIMEOUT_MS).execute().discovery ?: return
        update(host, document, allowFingerprintChange)
    }

    fun update(host: HostRecord, json: JSONObject, allowFingerprintChange: Boolean = false): HostRecord? {
        val compatibility = json.optJSONObject("appCompatibility")
        return store.applyDiscovery(
            host.origin,
            json.optString("name", ""),
            json.optString("kind", ""),
            discoveryFingerprint(json),
            parseHostRoutes(json.optJSONArray("routes")),
            compatibility?.optString("minAppVersion", ""),
            compatibility?.optString("recommendedAppVersion", ""),
            expected = host,
            allowFingerprintChange = allowFingerprintChange,
        )
    }

    companion object {
        const val CONNECT_TIMEOUT_MS = 5000
        /** Discovery shares the public tunnel's latency tail with the host list; allow a slower response. */
        const val READ_TIMEOUT_MS = 15000
    }
}

internal fun discoveryDocument(connection: HttpURLConnection): JSONObject? {
    connection.inputStream.use { stream ->
        val out = ByteArrayOutputStream()
        val buffer = ByteArray(4096)
        while (true) {
            val count = stream.read(buffer)
            if (count < 0) break
            if (out.size() + count > 64 * 1024) return null
            out.write(buffer, 0, count)
        }
        return runCatching { JSONObject(out.toString(StandardCharsets.UTF_8.name())) }.getOrNull()
    }
}

internal fun discoveryFingerprint(json: JSONObject): String? {
    val value = json.optJSONObject("node")?.opt("fingerprint") ?: json.opt("fingerprint")
    return (value as? String)?.takeIf { it.isNotBlank() && it.length <= 128 && it.none(Char::isISOControl) }
}
