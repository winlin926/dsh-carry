package com.winlin926.dshcarry.net

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import java.security.MessageDigest
import java.security.Signature
import java.security.spec.ECGenParameterSpec

/**
 * One-time EC P-256 bootstrap key bound to a public origin. The private key never leaves
 * AndroidKeyStore and is deleted as soon as the HTTPS credential redemption succeeds.
 */
internal object BootstrapKeyStore {
    private const val KEYSTORE = "AndroidKeyStore"
    private const val ALIAS_PREFIX = "dsh-rc-bootstrap:"
    private const val EC_CURVE = "secp256r1"
    private val lock = Any()

    private fun aliasFor(publicOrigin: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(publicOrigin.toByteArray(StandardCharsets.UTF_8))
        return ALIAS_PREFIX + digest.joinToString("") { "%02x".format(it) }
    }

    private fun keyStore(): KeyStore = KeyStore.getInstance(KEYSTORE).apply { load(null) }

    /** Returns SPKI Base64 of the P-256 public key, or empty when AndroidKeyStore is unavailable. */
    fun getOrCreatePublicKeySpkiBase64(publicOrigin: String): String = synchronized(lock) {
        val alias = aliasFor(publicOrigin)
        try {
            val store = keyStore()
            val existing = store.getCertificate(alias)?.publicKey
            if (existing != null) return@synchronized Base64.encodeToString(existing.encoded, Base64.NO_WRAP)
            val generator = java.security.KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, KEYSTORE)
            generator.initialize(
                KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_SIGN)
                    .setDigests(KeyProperties.DIGEST_SHA256)
                    .setAlgorithmParameterSpec(ECGenParameterSpec(EC_CURVE))
                    .build(),
            )
            Base64.encodeToString(generator.generateKeyPair().public.encoded, Base64.NO_WRAP)
        } catch (_: Exception) {
            ""
        }
    }

    fun hasPendingKey(publicOrigin: String): Boolean = synchronized(lock) {
        try {
            keyStore().containsAlias(aliasFor(publicOrigin))
        } catch (_: Exception) {
            false
        }
    }

    /** Signs the canonical redemption statement; null if no key exists or signing failed. */
    fun signRedemption(
        publicOrigin: String,
        fingerprint: String,
        deviceId: String,
        timestamp: Long,
        nonce: String,
    ): String? = synchronized(lock) {
        try {
            val store = keyStore()
            val alias = aliasFor(publicOrigin)
            val privateKey = (store.getKey(alias, null) as? java.security.PrivateKey) ?: return@synchronized null
            val message = "v1\n$fingerprint\n$publicOrigin\n$deviceId\n$timestamp\n$nonce"
            val signer = Signature.getInstance("SHA256withECDSA")
            signer.initSign(privateKey)
            signer.update(message.toByteArray(StandardCharsets.UTF_8))
            Base64.encodeToString(signer.sign(), Base64.NO_WRAP)
        } catch (_: Exception) {
            null
        }
    }

    fun clear(publicOrigin: String) {
        synchronized(lock) {
            try {
                val store = keyStore()
                val alias = aliasFor(publicOrigin)
                if (store.containsAlias(alias)) store.deleteEntry(alias)
            } catch (_: Exception) {
                // KeyStore may be unavailable in tests; redemption simply remains pending.
            }
        }
    }
}
