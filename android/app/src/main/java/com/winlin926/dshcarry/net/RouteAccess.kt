package com.winlin926.dshcarry.net

import com.winlin926.dshcarry.model.ConnectionMode
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRoute
import com.winlin926.dshcarry.model.HostRouteType
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets
import java.util.UUID

/** Discovery identifies a candidate. Only an authenticated response proves access. */
internal object RouteAccess {
    private val CREDENTIAL_PATTERN = Regex("^(?:relay-[a-f0-9]{64}|[A-Za-z0-9_-]{1,64})\\.[A-Za-z0-9_-]{16,128}$")
    private val DEVICE_ID_PATTERN = Regex("^[A-Za-z0-9_-]{8,64}$")

    fun candidate(record: HostRecord?, target: String, separate: HostRecord?): HostRoute? {
        if (record == null || record.fingerprint.isNullOrBlank()) return null
        val route = record.allowedRoutes.firstOrNull { it.origin == target } ?: return null
        if (separate != null && separate.id != record.id && separate.fingerprintFor(target) != record.fingerprintFor(target)) return null
        if (target != record.origin && route.type == HostRouteType.SELF_HOSTED &&
            (separate?.fingerprint != record.fingerprint || separate.origin != target)) return null
        return route
    }

    fun validCredential(value: String) = CREDENTIAL_PATTERN.matches(value)

    fun credential(header: String?, relay: Boolean): String? {
        val name = if (relay) "dsh_session=" else "dsh_rc="
        return header?.split(';')?.map { it.trim() }?.singleOrNull { it.startsWith(name) && it.length > name.length }
    }

    fun credentialValue(header: String?, relay: Boolean = false): String? =
        credential(header, relay)?.substringAfter('=')

    private fun localCookie(header: String?, primary: String?): String? =
        credential(header, false)?.takeUnless { it == primary }

    /** Scoped and recovered LAN routes already prove the computer during route selection. */
    fun provesLanOnSelection(host: HostRecord, target: String) =
        target != host.origin && (target == host.recoveredLan || host.computerFingerprint != null)

    /** Only a scoped grant or an independent legacy LAN cookie may prove a moved address. */
    fun recoveryCredentials(host: HostRecord, grant: String?, cookies: (String) -> String?): List<String> {
        if (host.computerFingerprint != null) return listOfNotNull(grant)
        val local = host.effectiveRoutes.filter { it.type == HostRouteType.LAN && it.origin.startsWith("http://") }
        if (local.isEmpty()) return emptyList()
        val public = if (host.origin.startsWith("https://")) credential(cookies(host.origin), false) else null
        return local.mapNotNull {
            localCookie(cookies(it.origin), public)?.substringAfter('=')?.takeIf(::validCredential)
        }.distinct()
    }

    fun interface Authorization {
        fun activate(): AuthCheckResult
    }

    class Redemption(private val redeem: () -> AuthCheckResult) : Authorization {
        override fun activate() = redeem()
    }

    enum class AuthCheckResult : Authorization {
        AUTHORIZED, UNAUTHORIZED, REVOKED, TRANSIENT_ERROR;

        override fun activate() = this
    }

    /** No credential is sent to a new address. Only a verified winner may install a session cookie. */
    fun proveLan(
        target: String,
        credentials: List<String>,
        install: (String, String, Int) -> Boolean,
        verify: (String, String) -> Boolean = LanGrants.Companion::verify,
    ): Authorization {
        val value = credentials.firstOrNull { verify(target, it) }
            ?: return AuthCheckResult.UNAUTHORIZED
        return Authorization {
            if (install(target, value, 0)) AuthCheckResult.AUTHORIZED else AuthCheckResult.TRANSIENT_ERROR
        }
    }

    /** Read-only until activation. A discarded candidate must never consume a bootstrap key
     * or install a LAN grant. The caller has already checked this origin's discovery identity. */
    fun prepare(
        record: HostRecord,
        target: String,
        separate: HostRecord?,
        cookies: (String) -> String?,
        setOriginCookie: (String, String, Int) -> Boolean,
        grant: (HostRecord, String?) -> String?,
        verify: (String, String) -> Boolean = LanGrants.Companion::verify,
        check: (String, String) -> AuthCheckResult = ::checkAuthorization,
    ): Authorization {
        val type = candidate(record, target, separate)?.type ?: return AuthCheckResult.UNAUTHORIZED
        if (type == HostRouteType.PUBLIC && target == record.origin && BootstrapKeyStore.hasPendingKey(target)) {
            return Redemption {
                val result = redeemPublicCredentialIfPending(record, target, cookies, setOriginCookie)
                if (result == AuthCheckResult.AUTHORIZED) result
                else credential(cookies(target), false)?.let { check(target, it) } ?: result
            }
        }
        if (type == HostRouteType.LAN && target != record.origin) {
            if (provesLanOnSelection(record, target)) {
                val credentials = if (target == record.recoveredLan) recoveryCredentials(record, grant(record, null), cookies)
                    else listOfNotNull(grant(record, target))
                return proveLan(target, credentials, setOriginCookie, verify)
            }
            val local = localCookie(cookies(target), credential(cookies(record.origin), false))
                ?: return AuthCheckResult.UNAUTHORIZED
            return check(target, local)
        }
        val local = credential(cookies(target), type == HostRouteType.SELF_HOSTED) ?: return AuthCheckResult.UNAUTHORIZED
        if (type == HostRouteType.SELF_HOSTED && record.computerFingerprint != null) {
            return checkAuthorization(target, local, record.computerFingerprint)
        }
        return check(target, local)
    }

    /** Redeems a LAN-first pairing's one-time AndroidKeyStore key over HTTPS for the primary cookie. */
    fun redeemPublicCredentialIfPending(
        record: HostRecord,
        publicOrigin: String,
        cookies: (String) -> String?,
        setOriginCookie: (String, String, Int) -> Boolean,
        check: (String, String) -> AuthCheckResult = ::checkAuthorization,
    ): AuthCheckResult {
        if (record.mode == ConnectionMode.LAN_ONLY || !record.allows(publicOrigin) ||
            !publicOrigin.startsWith("https://") || !BootstrapKeyStore.hasPendingKey(publicOrigin)) {
            return AuthCheckResult.UNAUTHORIZED
        }
        val deviceId = record.effectiveRoutes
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

    fun checkAuthorization(origin: String, credential: String): AuthCheckResult = checkAuthorization(origin, credential, null)

    /** A paired relay may land on its list even while the selected computer is offline. */
    fun pairedEntry(link: HostUrlPolicy.PairingUrl, header: String?): Boolean {
        val origin = link.origin
        val relay = link.pairToken == null
        val cookie = credential(header, relay) ?: return false
        if (!relay) return authorized(origin, cookie)
        val target = link.relayHostId ?: return false
        val connection = URL("$origin/v1/hosts").openConnection() as HttpURLConnection
        return try {
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.connectTimeout = 3000
            connection.readTimeout = 5000
            connection.setRequestProperty("Cookie", cookie)
            if (connection.responseCode != HttpURLConnection.HTTP_OK) return false
            val hosts = discoveryDocument(connection)?.optJSONArray("hosts") ?: return false
            (0 until hosts.length()).any { hosts.optJSONObject(it)?.optString("hostId") == target }
        } catch (_: Exception) {
            false
        } finally {
            connection.disconnect()
        }
    }

    private fun checkAuthorization(origin: String, credential: String, computer: String?): AuthCheckResult {
        val connection = URL("$origin/rc/ping").openConnection() as HttpURLConnection
        return try {
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.connectTimeout = 1200
            connection.readTimeout = 1500
            connection.setRequestProperty("Cookie", credential)
            when (val code = connection.responseCode) {
                HttpURLConnection.HTTP_NO_CONTENT -> if (computer == null || connection.getHeaderField("X-DSH-Computer") == computer)
                    AuthCheckResult.AUTHORIZED else AuthCheckResult.UNAUTHORIZED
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
