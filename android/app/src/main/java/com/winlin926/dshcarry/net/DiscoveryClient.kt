package com.winlin926.dshcarry.net

import android.util.Log
import com.winlin926.dshcarry.data.HostStore
import com.winlin926.dshcarry.model.HostRoute
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.model.MAX_HOST_ROUTES
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets

/** Fetches public, non-secret discovery metadata. Never logs URLs, cookies, or response bodies. */
class DiscoveryClient(private val store: HostStore) {

    fun discover(rawOrigin: String): Boolean {
        val origin = HostUrlPolicy.normalizeHostOrigin(rawOrigin) ?: return false
        if (store.findByOrigin(origin)?.allows(origin) != true) return false
        var connection: HttpURLConnection? = null
        return try {
            val url = URL("$origin/.well-known/dsh-remote")
            connection = url.openConnection() as? HttpURLConnection ?: return false
            connection.connectTimeout = CONNECT_TIMEOUT_MS
            connection.readTimeout = READ_TIMEOUT_MS
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.requestMethod = "GET"
            connection.setRequestProperty("Accept", "application/json")
            // Deliberately keep the platform default TLS socket factory and hostname verifier.
            if (connection.responseCode != HttpURLConnection.HTTP_OK) return false
            val json = discoveryDocument(connection) ?: return false
            val name = json.optString("name", "")
                .takeIf { it.isNotBlank() && it.length <= 80 && it.none { c -> c.isISOControl() } }
            val kind = json.optString("kind", "").takeIf { it == "gateway" || it == "service" }
            val fingerprint = discoveryFingerprint(json)
            // Only the saved address can update its route hints. A different LAN endpoint
            // must never replace this record, even if it repeats the public fingerprint.
            val expected = store.findByOrigin(origin)?.fingerprint
            if (!expected.isNullOrBlank() && expected != fingerprint) return false
            val routes = parseRoutes(json)
            val appCompat = json.optJSONObject("appCompatibility")
            val minAppVersion = appCompat?.optString("minAppVersion", "")
                ?.trim()
                ?.takeIf { it.isNotEmpty() && it.length <= 64 && it.none { c -> c.isISOControl() } }
            val recommendedAppVersion = appCompat?.optString("recommendedAppVersion", "")
                ?.trim()
                ?.takeIf { it.isNotEmpty() && it.length <= 64 && it.none { c -> c.isISOControl() } }
            if (name == null && kind == null && fingerprint == null && routes == null && minAppVersion == null && recommendedAppVersion == null) {
                return false
            }
            store.applyDiscovery(origin, name, kind, fingerprint, routes, minAppVersion, recommendedAppVersion) != null
        } catch (e: Exception) {
            // Silent degradation for the UI; only the exception type is logged (never the URL).
            Log.w(TAG, "Discovery unavailable (${e.javaClass.simpleName})")
            false
        } finally {
            connection?.disconnect()
        }
    }

    private fun parseRoutes(json: JSONObject): List<HostRoute>? {
        val array = json.optJSONArray("routes") ?: return null
        val routes = ArrayList<HostRoute>()
        val seen = HashSet<String>()
        for (i in 0 until array.length()) {
            if (routes.size >= MAX_HOST_ROUTES) break
            val item = array.optJSONObject(i) ?: continue
            val type = HostRouteType.fromWire(item.optString("type", "")) ?: continue
            val routeOrigin = HostUrlPolicy.normalizeHostOrigin(item.optString("origin", "")) ?: continue
            if (seen.add(routeOrigin)) routes.add(HostRoute(type, routeOrigin))
        }
        return routes.takeIf { it.isNotEmpty() }
    }

    companion object {
        const val CONNECT_TIMEOUT_MS = 5000
        /** Discovery shares the public tunnel's latency tail with the host list; allow a slower response. */
        const val READ_TIMEOUT_MS = 15000
        private const val TAG = "DshCarryDiscovery"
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
