package com.winlin926.dshcarry.net

import com.winlin926.dshcarry.data.HostStore
import com.winlin926.dshcarry.data.ProtectedStorage
import com.winlin926.dshcarry.engine.GeckoRuntimeHolder
import com.winlin926.dshcarry.model.ConnectionMode
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRoute
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.model.effectiveRoutes
import com.winlin926.dshcarry.model.sanitizeRoutes
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.security.KeyFactory
import java.security.MessageDigest
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import java.util.Base64
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import org.json.JSONObject

/** Only the paired HTTPS entry can provision a grant. Probes never rotate credentials. */
internal class LanGrants(private val store: HostStore, private val storage: ProtectedStorage) {
    fun prepare(host: HostRecord, active: String, bootstrapLan: String? = null) {
        if (active != host.origin || !active.startsWith("https://") || host.mode != ConnectionMode.AUTO ||
            host.fingerprint.isNullOrBlank() || host.effectiveRoutes().none { it.origin == active && it.type != HostRouteType.LAN } ||
            store.isRevoked(active) || !preparing.add(active)) return
        try {
            val relay = host.kind == HostRecord.KIND_SERVICE
            val source = RouteAccess.credential(GeckoRuntimeHolder.getCookieHeader(active), relay) ?: return
            val previous = read(host) ?: bootstrapLan?.takeIf(RouteAccess::validCredential)
            val nonce = UUID.randomUUID().toString().replace("-", "")
            val payload = JSONObject().put("version", 1).put("nonce", nonce)
            if (!relay) payload.put("fingerprint", host.fingerprint)
            previous?.let { payload.put("known", known(it)) }
            val reply = request(active, "/rc/connection") {
                requestMethod = "POST"
                doOutput = true
                setRequestProperty("Cookie", source)
                setRequestProperty("Origin", active)
                setRequestProperty("Content-Type", "application/json")
                outputStream.use { it.write(payload.toString().toByteArray()) }
            } ?: return
            val fingerprint = reply.optString("fingerprint").takeIf { it.matches(Regex("[a-f0-9]{32}")) } ?: return
            val credential = if (reply.has("credential")) reply.optString("credential") else previous ?: return
            if (!RouteAccess.validCredential(credential) || credential.substringBefore('.') != reply.optString("deviceId") ||
                credential == source.substringAfter('=') || (!relay && credential.substringBefore('.') != source.substringAfter('=').substringBefore('.'))) return
            val age = reply.optInt("maxAge").takeIf { it in 1..2592000 } ?: return
            val targets = reply.optJSONArray("lanOrigins") ?: return
            val routes = sanitizeRoutes((0 until targets.length()).mapNotNull { i ->
                val target = HostUrlPolicy.normalizeHostOrigin(targets.optString(i)) ?: return@mapNotNull null
                val name = URI(target).host ?: return@mapNotNull null
                if (name == URI(active).host || (!target.startsWith("https://") && !HostUrlPolicy.isPrivateOrLoopbackHost(name))) return@mapNotNull null
                HostRoute(HostRouteType.LAN, target)
            })
            if (routes.isEmpty() || store.isRevoked(active) || store.findByOrigin(active)?.mode != ConnectionMode.AUTO) return
            val signed = !relay && verifyIdentity(reply, active, fingerprint, nonce)
            val bound = store.bindComputer(host, fingerprint, routes, signed) ?: return
            val data = JSONObject().put("credential", credential).put("origins", org.json.JSONArray(routes.map { it.origin }))
            if (storage.write("lan:${bound.id}", fingerprint, data, age) &&
                (store.isRevoked(active) || store.findByOrigin(active)?.id != bound.id)) storage.remove("lan:${bound.id}")
        } finally {
            preparing.remove(active)
        }
    }

    fun read(host: HostRecord, target: String? = null): String? {
        val fingerprint = host.computerFingerprint ?: return null
        val data = storage.read("lan:${host.id}", fingerprint) ?: return null
        val origins = data.optJSONArray("origins") ?: return null
        if (target != null && (0 until origins.length()).none { origins.optString(it) == target }) return null
        return data.optString("credential").takeIf(RouteAccess::validCredential)
    }

    companion object {
        private val preparing = ConcurrentHashMap.newKeySet<String>()

        /** Older Android versions without Ed25519 can use the grant but cannot merge independent addresses. */
        internal fun verifyIdentity(reply: JSONObject, origin: String, fingerprint: String, nonce: String): Boolean = runCatching {
            val decode = Base64.getUrlDecoder()
            val spki = decode.decode(reply.getString("publicKey"))
            val hash = MessageDigest.getInstance("SHA-256").digest(spki).take(16).joinToString("") { "%02x".format(it) }
            if (hash != fingerprint) return false
            val key = KeyFactory.getInstance("Ed25519").generatePublic(X509EncodedKeySpec(spki))
            val statement = "dsh-connection-v1\n$origin\n$fingerprint\n${reply.getString("deviceId")}\n$nonce"
            Signature.getInstance("Ed25519").run {
                initVerify(key)
                update(statement.toByteArray())
                verify(decode.decode(reply.getString("signature")))
            }
        }.getOrDefault(false)

        private fun digest(value: String) = MessageDigest.getInstance("SHA-256").digest(value.toByteArray())
        private fun known(credential: String): String {
            val hex = digest(credential.substringAfter('.')).joinToString("") { "%02x".format(it) }
            return Base64.getUrlEncoder().withoutPadding().encodeToString(digest(hex))
        }

        internal fun matches(credential: String, target: String, nonce: String, proof: String): Boolean {
            val mac = Mac.getInstance("HmacSHA256")
            mac.init(SecretKeySpec(digest(credential.substringAfter('.')), "HmacSHA256"))
            val message = "dsh-lan-v1\n${credential.substringBefore('.')}\n$target\n$nonce"
            val expected = Base64.getUrlEncoder().withoutPadding().encodeToString(mac.doFinal(message.toByteArray()))
            return MessageDigest.isEqual(expected.toByteArray(), proof.toByteArray())
        }

        fun verify(target: String, credential: String): Boolean {
            val nonce = UUID.randomUUID().toString().replace("-", "")
            val response = request(target, "/rc/lan-proof") {
                setRequestProperty("X-DSH-Device", credential.substringBefore('.'))
                setRequestProperty("X-DSH-Challenge", nonce)
            } ?: return false
            return matches(credential, target, nonce, response.optString("proof"))
        }

        private fun request(origin: String, path: String, configure: HttpURLConnection.() -> Unit): JSONObject? {
            val connection = URL(origin + path).openConnection() as HttpURLConnection
            return try {
                connection.instanceFollowRedirects = false
                connection.useCaches = false
                connection.connectTimeout = 2000
                connection.readTimeout = 4000
                connection.configure()
                if (connection.responseCode == 200) discoveryDocument(connection) else null
            } catch (_: Exception) {
                null
            } finally {
                connection.disconnect()
            }
        }
    }
}
