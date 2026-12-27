package com.winlin926.dshcarry.net

import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.model.effectiveRoutes
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets
import java.util.UUID

/** Discovery identifies a candidate. Only an authenticated response proves access. */
internal object RouteAccess {
    private val CREDENTIAL_PATTERN = Regex("^[A-Za-z0-9_-]{1,64}\\.[A-Za-z0-9_-]{16,128}$")
    private val DEVICE_ID_PATTERN = Regex("^[A-Za-z0-9_-]{8,64}$")

    fun candidate(record: HostRecord?, target: String, separate: HostRecord?): Boolean {
        if (record == null || record.fingerprint.isNullOrBlank()) return false
        val route = record.effectiveRoutes().firstOrNull { it.origin == target } ?: return false
        if (target == record.origin || route.type == HostRouteType.LAN || route.type == HostRouteType.PUBLIC) return true
        return separate?.fingerprint == record.fingerprint && separate.origin == target
    }

    fun mayMirror(record: HostRecord, target: String): Boolean =
        record.kind != HostRecord.KIND_SERVICE && record.origin.startsWith("https://") &&
            target.startsWith("https://") && record.origin != target &&
            record.effectiveRoutes().any { it.origin == target && it.type == HostRouteType.LAN }

    // The fingerprint is public metadata. Before sharing a credential, also require
    // the paired HTTPS origin itself (with normal TLS validation) to advertise this exact LAN URL.
    fun advertisedByGateway(record: HostRecord, target: String): Boolean {
        if (!record.origin.startsWith("https://") || record.origin == target) return false
        if (record.effectiveRoutes().none { it.origin == target && it.type == HostRouteType.LAN }) return false
        val document = discoveryFor(record.origin) ?: return false
        if (document.optString("kind") != record.kind || discoveryFingerprint(document) != record.fingerprint) return false
        val routes = document.optJSONArray("routes") ?: return false
        return (0 until routes.length()).any { i ->
            val item = routes.optJSONObject(i)
            item?.optString("type") == "lan" && HostUrlPolicy.normalizeHostOrigin(item.optString("origin")) == target
        }
    }

    fun credential(header: String?, relay: Boolean): String? {
        val name = if (relay) "dsh_session=" else "dsh_rc="
        return header?.split(';')?.map { it.trim() }?.singleOrNull { it.startsWith(name) && it.length > name.length }
    }

    private fun credentialValue(header: String?, relay: Boolean): String? =
        credential(header, relay)?.substringAfter('=', "")?.takeIf { it.isNotEmpty() }

    enum class AuthCheckResult { AUTHORIZED, UNAUTHORIZED, REVOKED, TRANSIENT_ERROR }

    /** The caller has already matched the discovery fingerprint. Never swap relay and gateway cookies. */
    fun authorize(
        record: HostRecord,
        target: String,
        separate: HostRecord?,
        cookies: (String) -> String?,
        mirror: (String, String) -> Boolean,
        advertised: (HostRecord, String) -> Boolean = ::advertisedByGateway,
        check: (String, String) -> AuthCheckResult = ::checkAuthorization,
        setOriginCookie: (String, String, Int) -> Boolean = { _, _, _ -> false },
        requestLan: (String, String, String) -> String? = ::requestLanCredential,
    ): AuthCheckResult {
        if (!candidate(record, target, separate)) return AuthCheckResult.UNAUTHORIZED
        val relay = record.effectiveRoutes().any { it.origin == target && it.type == HostRouteType.SELF_HOSTED }
        val sourceOrigin = record.origin
        val sourceRelay = record.effectiveRoutes().any { it.origin == sourceOrigin && it.type == HostRouteType.SELF_HOSTED }
        val sourceCredential = credential(cookies(sourceOrigin), sourceRelay)
        if (target.startsWith("https://") && target == sourceOrigin && BootstrapKeyStore.hasPendingKey(target)) {
            if (redeemPublicCredentialIfPending(record, target, cookies, setOriginCookie) == AuthCheckResult.AUTHORIZED) {
                return AuthCheckResult.AUTHORIZED
            }
        }
        val existing = credential(cookies(target), relay)
        if (existing != null) {
            if (target.startsWith("http://") && target != sourceOrigin) {
                // Plain HTTP LAN keeps its independent credential; a public credential is never mirrored there.
                if (sourceCredential != null && existing == sourceCredential) {
                    return tryIssueLanCredential(
                        record, target, sourceOrigin, sourceCredential,
                        advertised, requestLan, setOriginCookie, check, AuthCheckResult.UNAUTHORIZED,
                    )
                }
                val result = check(target, existing)
                if (result == AuthCheckResult.AUTHORIZED || result == AuthCheckResult.TRANSIENT_ERROR) return result
                return tryIssueLanCredential(
                    record, target, sourceOrigin, sourceCredential,
                    advertised, requestLan, setOriginCookie, check, result,
                )
            }
            val result = check(target, existing)
            if (result == AuthCheckResult.AUTHORIZED || result == AuthCheckResult.TRANSIENT_ERROR) return result
            if (!mayMirror(record, target)) return result
            val source = credential(cookies(sourceOrigin), false) ?: return result
            // Re-pairing rotates the gateway credential. An HTTPS LAN mirror still holding the previous
            // value may be replaced by the fresh public credential once the gateway vouches for it.
            if (source == existing) return result
            return mirrorAndAuthorize(record, target, source, result, advertised, mirror, check)
        }
        if (target.startsWith("http://") && target != sourceOrigin) {
            return tryIssueLanCredential(
                record, target, sourceOrigin, sourceCredential,
                advertised, requestLan, setOriginCookie, check, AuthCheckResult.UNAUTHORIZED,
            )
        }
        if (!mayMirror(record, target)) return AuthCheckResult.UNAUTHORIZED
        val source = credential(cookies(sourceOrigin), false) ?: return AuthCheckResult.UNAUTHORIZED
        return mirrorAndAuthorize(record, target, source, AuthCheckResult.UNAUTHORIZED, advertised, mirror, check)
    }

    /** Verifies the public credential against [target] before copying it; [fallback] applies otherwise. */
    private fun mirrorAndAuthorize(
        record: HostRecord,
        target: String,
        source: String,
        fallback: AuthCheckResult,
        advertised: (HostRecord, String) -> Boolean,
        mirror: (String, String) -> Boolean,
        check: (String, String) -> AuthCheckResult,
    ): AuthCheckResult {
        if (!advertised(record, target)) return fallback
        val result = check(target, source)
        if (result != AuthCheckResult.AUTHORIZED) return result
        return if (mirror(record.origin, target)) result else AuthCheckResult.TRANSIENT_ERROR
    }

    private fun tryIssueLanCredential(
        record: HostRecord,
        target: String,
        sourceOrigin: String,
        sourceCookieHeader: String?,
        advertised: (HostRecord, String) -> Boolean,
        requestLan: (String, String, String) -> String?,
        setOriginCookie: (String, String, Int) -> Boolean,
        check: (String, String) -> AuthCheckResult,
        fallback: AuthCheckResult,
    ): AuthCheckResult {
        if (sourceCookieHeader == null || !sourceOrigin.startsWith("https://")) return fallback
        if (!advertised(record, target)) return fallback
        val issued = requestLan(sourceOrigin, target, sourceCookieHeader) ?: return fallback
        if (!CREDENTIAL_PATTERN.matches(issued)) return fallback
        val result = check(target, "dsh_rc=$issued")
        if (result != AuthCheckResult.AUTHORIZED) return result
        return if (setOriginCookie(target, issued, 0)) result else AuthCheckResult.TRANSIENT_ERROR
    }

    /** Old hosts without /rc/lan-credential return 404/405 and degrade silently. */
    fun requestLanCredential(sourceOrigin: String, target: String, sourceCookieHeader: String): String? {
        if (!sourceOrigin.startsWith("https://")) return null
        val value = credential(sourceCookieHeader, false) ?: credential(sourceCookieHeader, true)
        if (value == null || !CREDENTIAL_PATTERN.matches(value.substringAfter('='))) return null
        val connection = URL("$sourceOrigin/rc/lan-credential").openConnection() as HttpURLConnection
        return try {
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.connectTimeout = 1200
            connection.readTimeout = 1800
            connection.requestMethod = "POST"
            connection.doOutput = true
            connection.setRequestProperty("Cookie", value)
            connection.setRequestProperty("Origin", sourceOrigin)
            connection.setRequestProperty("Accept", "application/json")
            connection.setRequestProperty("Content-Type", "application/json")
            connection.outputStream.use { it.write("{}".toByteArray(StandardCharsets.UTF_8)) }
            if (connection.responseCode != HttpURLConnection.HTTP_OK) return null
            val json = discoveryDocument(connection) ?: return null
            val issued = json.optString("credential", "")
            if (!CREDENTIAL_PATTERN.matches(issued)) return null
            val origins = json.optJSONArray("lanOrigins")
            if (origins != null && (0 until origins.length()).none { i -> origins.optString(i) == target }) return null
            issued
        } catch (_: Exception) {
            null
        } finally {
            connection.disconnect()
        }
    }

    /** Redeems a LAN-first pairing's one-time AndroidKeyStore key over HTTPS for the primary cookie. */
    fun redeemPublicCredentialIfPending(
        record: HostRecord,
        publicOrigin: String,
        cookies: (String) -> String?,
        setOriginCookie: (String, String, Int) -> Boolean,
        check: (String, String) -> AuthCheckResult = ::checkAuthorization,
    ): AuthCheckResult {
        if (!publicOrigin.startsWith("https://") || !BootstrapKeyStore.hasPendingKey(publicOrigin)) {
            return AuthCheckResult.UNAUTHORIZED
        }
        val deviceId = record.effectiveRoutes()
            .filter { it.type == HostRouteType.LAN || it.origin == publicOrigin }
            .sortedBy { it.origin == publicOrigin }
            .asSequence()
            .mapNotNull { route ->
                credentialValue(cookies(route.origin), route.type == HostRouteType.SELF_HOSTED)?.substringBefore('.')
            }
            .firstOrNull { DEVICE_ID_PATTERN.matches(it) } ?: return AuthCheckResult.UNAUTHORIZED
        val document = discoveryFor(publicOrigin) ?: return AuthCheckResult.TRANSIENT_ERROR
        val fingerprint = discoveryFingerprint(document) ?: return AuthCheckResult.UNAUTHORIZED
        if (!record.fingerprint.isNullOrBlank() && record.fingerprint != fingerprint) return AuthCheckResult.UNAUTHORIZED
        val timestamp = System.currentTimeMillis()
        val nonce = UUID.randomUUID().toString().replace("-", "")
        val signature = BootstrapKeyStore.signRedemption(publicOrigin, fingerprint, deviceId, timestamp, nonce)
            ?: return AuthCheckResult.UNAUTHORIZED
        val connection = URL("$publicOrigin/rc/public-credential").openConnection() as HttpURLConnection
        return try {
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.connectTimeout = 1200
            connection.readTimeout = 1800
            connection.requestMethod = "POST"
            connection.doOutput = true
            connection.setRequestProperty("Origin", publicOrigin)
            connection.setRequestProperty("Accept", "application/json")
            connection.setRequestProperty("Content-Type", "application/json")
            val payload = JSONObject()
                .put("deviceId", deviceId)
                .put("timestamp", timestamp)
                .put("nonce", nonce)
                .put("signature", signature)
                .toString()
            connection.outputStream.use { it.write(payload.toByteArray(StandardCharsets.UTF_8)) }
            if (connection.responseCode != HttpURLConnection.HTTP_OK) return AuthCheckResult.UNAUTHORIZED
            val response = discoveryDocument(connection) ?: return AuthCheckResult.UNAUTHORIZED
            val issued = response.optString("credential", "")
            if (!CREDENTIAL_PATTERN.matches(issued)) return AuthCheckResult.UNAUTHORIZED
            if (check(publicOrigin, "dsh_rc=$issued") != AuthCheckResult.AUTHORIZED) return AuthCheckResult.UNAUTHORIZED
            if (!setOriginCookie(publicOrigin, issued, response.optInt("maxAge", 0))) return AuthCheckResult.TRANSIENT_ERROR
            BootstrapKeyStore.clear(publicOrigin)
            AuthCheckResult.AUTHORIZED
        } catch (_: Exception) {
            AuthCheckResult.TRANSIENT_ERROR
        } finally {
            connection.disconnect()
        }
    }

    private fun discoveryFor(origin: String): JSONObject? {
        if (!origin.startsWith("https://")) return null
        val connection = URL("$origin/.well-known/dsh-remote").openConnection() as HttpURLConnection
        return try {
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.connectTimeout = 1200
            connection.readTimeout = 1800
            if (connection.responseCode != HttpURLConnection.HTTP_OK) return null
            discoveryDocument(connection)
        } catch (_: Exception) {
            null
        } finally {
            connection.disconnect()
        }
    }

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
