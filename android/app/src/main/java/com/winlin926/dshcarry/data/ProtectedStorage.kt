package com.winlin926.dshcarry.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONObject

/** Short-lived, device-local data. A copied preference or missing key is a cache miss. IO thread only. */
internal class ProtectedStorage(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences(ALIAS, Context.MODE_PRIVATE)

    fun read(slot: String, owner: String): JSONObject? = runCatching {
        val raw = prefs.getString(slot, null) ?: return null
        val bytes = Base64.getDecoder().decode(raw)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes, 0, 12))
        cipher.updateAAD("$slot\n$owner".toByteArray())
        val data = JSONObject(cipher.doFinal(bytes, 12, bytes.size - 12).decodeToString())
        if (data.getLong("expires") <= System.currentTimeMillis()) {
            if (prefs.getString(slot, null) == raw) remove(slot)
            return null
        }
        data
    }.getOrNull()

    fun write(slot: String, owner: String, data: JSONObject, ttlSeconds: Int): Boolean = runCatching {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key())
        cipher.updateAAD("$slot\n$owner".toByteArray())
        val plain = data.put("expires", System.currentTimeMillis() + ttlSeconds * 1000L).toString().toByteArray()
        val sealed = Base64.getEncoder().encodeToString(cipher.iv + cipher.doFinal(plain))
        prefs.edit().putString(slot, sealed).commit()
    }.getOrDefault(false)

    fun remove(slot: String) = prefs.edit().remove(slot).apply()

    companion object {
        private const val ALIAS = "dsh-carry-private-v1"
        @Synchronized private fun key(): SecretKey {
            val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            (store.getKey(ALIAS, null) as? SecretKey)?.let { return it }
            return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
                init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
                generateKey()
            }
        }
    }
}
