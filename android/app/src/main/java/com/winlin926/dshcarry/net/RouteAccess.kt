package com.winlin926.dshcarry.net

import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.model.effectiveRoutes
import java.net.HttpURLConnection
import java.net.URL

/** Discovery identifies a candidate. Only an authenticated response proves access. */
internal object RouteAccess {
    fun candidate(record: HostRecord?, target: String, separate: HostRecord?): Boolean {
        if (record == null || record.fingerprint.isNullOrBlank()) return false
        if (record.effectiveRoutes().none { it.origin == target }) return false
        if (target == record.origin) return true
        if (separate?.fingerprint != null && separate.fingerprint != record.fingerprint) return false
        // Old versions mirrored public cookies into HTTP. A stored cookie by itself is not a LAN pairing.
        return target.startsWith("https://") ||
            (separate?.origin == target && separate.fingerprint == record.fingerprint)
    }

    fun mayMirror(record: HostRecord, target: String): Boolean =
        record.kind != HostRecord.KIND_SERVICE && record.origin.startsWith("https://") &&
            target.startsWith("https://") && record.origin != target &&
            record.effectiveRoutes().any { it.origin == target && it.type == HostRouteType.LAN }

    // The fingerprint is public metadata. Before sharing a gateway credential, also require
    // the paired HTTPS gateway itself (with normal TLS validation) to advertise this exact URL.
    fun advertisedByGateway(record: HostRecord, target: String): Boolean {
        if (!mayMirror(record, target)) return false
        val connection = URL(record.origin + "/.well-known/dsh-remote").openConnection() as HttpURLConnection
        return try {
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.connectTimeout = 1200
            connection.readTimeout = 1500
            if (connection.responseCode != HttpURLConnection.HTTP_OK) return false
            val document = discoveryDocument(connection) ?: return false
            if (document.optString("kind") != "gateway" || discoveryFingerprint(document) != record.fingerprint) return false
            val routes = document.optJSONArray("routes") ?: return false
            (0 until routes.length()).any { i ->
                val item = routes.optJSONObject(i)
                item?.optString("type") == "lan" && HostUrlPolicy.normalizeHostOrigin(item.optString("origin")) == target
            }
        } finally {
            connection.disconnect()
        }
    }

    fun credential(header: String?, relay: Boolean): String? {
        val name = if (relay) "dsh_session=" else "dsh_rc="
        return header?.split(';')?.map { it.trim() }?.singleOrNull { it.startsWith(name) && it.length > name.length }
    }

    enum class AuthCheckResult { AUTHORIZED, UNAUTHORIZED, REVOKED, TRANSIENT_ERROR }

    fun checkAuthorization(origin: String, credential: String): AuthCheckResult {
        val connection = URL("$origin/rc/ping").openConnection() as HttpURLConnection
        return try {
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.connectTimeout = 1200
            connection.readTimeout = 1500
            connection.setRequestProperty("Cookie", credential)
            when (val code = connection.responseCode) {
                HttpURLConnection.HTTP_NO_CONTENT -> AuthCheckResult.AUTHORIZED
                HttpURLConnection.HTTP_UNAUTHORIZED -> AuthCheckResult.UNAUTHORIZED
                HttpURLConnection.HTTP_FORBIDDEN -> {
                    val signal = connection.getHeaderField("X-DSH-Access")
                    if (signal == "revoked") AuthCheckResult.REVOKED else AuthCheckResult.UNAUTHORIZED
                }
                else -> if (code in 500..599) AuthCheckResult.TRANSIENT_ERROR else AuthCheckResult.UNAUTHORIZED
            }
        } catch (_: Exception) {
            AuthCheckResult.TRANSIENT_ERROR
        } finally {
            connection.disconnect()
        }
    }

    fun authorized(origin: String, credential: String): Boolean =
        checkAuthorization(origin, credential) == AuthCheckResult.AUTHORIZED
}
