package com.winlin926.dshcarry.data

import android.content.Context
import android.net.Uri
import android.webkit.CookieManager
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.net.HostUrlPolicy
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/**
 * SharedPreferences + JSON store for non-secret host metadata only.
 * Cookies stay in WebView CookieManager and are expired on delete; they are never serialized here.
 */
class HostStore(context: Context) {
    private val appContext = context.applicationContext
    private val prefs = appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val lock = Any()

    fun getAll(): List<HostRecord> = synchronized(lock) {
        load().sortedWith(compareByDescending<HostRecord> { it.lastUsedAt }.thenBy { it.name.lowercase() })
    }

    /** UI preference only; stored beside (never inside) the hosts JSON. Defaults to off. */
    fun isAutoConnectLastHost(): Boolean = prefs.getBoolean(KEY_AUTO_CONNECT_LAST_HOST, false)

    fun setAutoConnectLastHost(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_AUTO_CONNECT_LAST_HOST, enabled).apply()
    }

    fun findByOrigin(rawOrigin: String): HostRecord? {
        val origin = HostUrlPolicy.normalizeHostOrigin(rawOrigin) ?: return null
        return synchronized(lock) { load().firstOrNull { it.origin == origin } }
    }

    /** Insert or touch an origin. Existing discovered name/kind/fingerprint are preserved. */
    fun upsertOrigin(
        rawOrigin: String,
        defaultName: String? = null,
        defaultKind: String? = null,
        now: Long = System.currentTimeMillis(),
    ): HostRecord? {
        val origin = HostUrlPolicy.normalizeHostOrigin(rawOrigin) ?: return null
        return synchronized(lock) {
            val records = load().toMutableList()
            val index = records.indexOfFirst { it.origin == origin }
            val existing = records.getOrNull(index)
            val record = if (existing != null) {
                existing.copy(lastUsedAt = now)
            } else {
                val host = Uri.parse(origin).host ?: origin
                val kind = normalizeKind(defaultKind)
                    ?: if (HostUrlPolicy.isPrivateOrLoopbackHost(host)) HostRecord.KIND_LAN else HostRecord.KIND_GATEWAY
                HostRecord(
                    id = stableId(origin),
                    name = cleanName(defaultName) ?: host,
                    origin = origin,
                    kind = kind,
                    fingerprint = null,
                    lastUsedAt = now,
                )
            }
            if (index >= 0) records[index] = record else records.add(record)
            save(records)
            record
        }
    }

    /** Apply discovery metadata without ever touching cookies or secret fields. */
    fun applyDiscovery(
        rawOrigin: String,
        name: String?,
        kind: String?,
        fingerprint: String?,
        now: Long = System.currentTimeMillis(),
    ): HostRecord? {
        val origin = HostUrlPolicy.normalizeHostOrigin(rawOrigin) ?: return null
        val cleanName = cleanName(name)
        val cleanKind = normalizeKind(kind)
        val cleanFingerprint = fingerprint
            ?.trim()
            ?.takeIf { it.isNotEmpty() && it.length <= 128 && it.none { c -> c.isISOControl() } }
        if (cleanName == null && cleanKind == null && cleanFingerprint == null) return null
        return synchronized(lock) {
            val records = load().toMutableList()
            val index = records.indexOfFirst { it.origin == origin }
            val existing = records.getOrNull(index)
            val host = Uri.parse(origin).host ?: origin
            val existingDefaultName = existing?.let { it.name == (Uri.parse(it.origin).host ?: it.origin) } ?: true
            val record = if (existing != null) {
                existing.copy(
                    // Keep a user-chosen rename; only replace the initial host/IP placeholder.
                    name = if (existingDefaultName) cleanName ?: existing.name else existing.name,
                    kind = cleanKind ?: existing.kind,
                    fingerprint = cleanFingerprint ?: existing.fingerprint,
                )
            } else {
                HostRecord(
                    id = stableId(origin),
                    name = cleanName ?: host,
                    origin = origin,
                    kind = cleanKind ?: if (HostUrlPolicy.isPrivateOrLoopbackHost(host)) HostRecord.KIND_LAN else HostRecord.KIND_GATEWAY,
                    fingerprint = cleanFingerprint,
                    lastUsedAt = now,
                )
            }
            if (index >= 0) records[index] = record else records.add(record)
            save(records)
            record
        }
    }

    fun rename(id: String, rawName: String): Boolean {
        val name = cleanName(rawName) ?: return false
        return synchronized(lock) {
            val records = load().toMutableList()
            val index = records.indexOfFirst { it.id == id }
            if (index < 0) return@synchronized false
            records[index] = records[index].copy(name = name)
            save(records)
            true
        }
    }

    /** Remove metadata and expire all cookies observed for this origin/domain, then flush. */
    fun delete(id: String): Boolean {
        val origin = synchronized(lock) {
            val records = load().toMutableList()
            val index = records.indexOfFirst { it.id == id }
            if (index < 0) return@synchronized null
            val removed = records.removeAt(index)
            save(records)
            removed.origin
        } ?: return false
        clearCookiesForOrigin(origin)
        return true
    }

    private fun clearCookiesForOrigin(origin: String) {
        val manager = CookieManager.getInstance()
        val host = Uri.parse(origin).host ?: return
        val paths = listOf("/", "/rc", "/rc/workspace-preview", "/rc/workspace-file")
        val names = LinkedHashSet<String>()
        for (path in paths) {
            val cookie = manager.getCookie(origin + path) ?: continue
            for (part in cookie.split(';')) {
                val name = part.substringBefore('=', "").trim()
                if (name.isNotEmpty()) names.add(name)
            }
        }
        if (names.isNotEmpty()) {
            val isIp = host.contains(':') || host.matches(Regex("^\\d{1,3}(\\.\\d{1,3}){3}$"))
            val domains = mutableListOf<String>()
            if (!isIp && host.contains('.')) {
                val labels = host.split('.')
                for (i in 0 until labels.size - 1) {
                    val suffix = labels.subList(i, labels.size).joinToString(".")
                    domains.add(suffix)
                    domains.add(".$suffix")
                }
            }
            val expires = "Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT"
            val secureSuffix = if (origin.startsWith("https://", ignoreCase = true)) "; Secure" else ""
            for (name in names) {
                val safeName = name.replace(Regex("[;\\r\\n]"), "")
                if (safeName.isEmpty()) continue
                for (path in paths) {
                    manager.setCookie(origin, "$safeName=; $expires; Path=$path$secureSuffix")
                    for (domain in domains) {
                        manager.setCookie(origin, "$safeName=; $expires; Path=$path; Domain=$domain$secureSuffix")
                    }
                }
            }
        }
        manager.flush()
    }

    private fun load(): List<HostRecord> {
        val raw = prefs.getString(KEY_HOSTS, null) ?: return emptyList()
        return try {
            val array = JSONArray(raw)
            val out = ArrayList<HostRecord>(array.length())
            for (i in 0 until array.length()) {
                val obj = array.optJSONObject(i) ?: continue
                val id = obj.optString("id", "").takeIf { it.isNotBlank() } ?: continue
                val origin = HostUrlPolicy.normalizeHostOrigin(obj.optString("origin", "")) ?: continue
                val name = cleanName(obj.optString("name", "")) ?: Uri.parse(origin).host ?: origin
                val kind = normalizeKind(obj.optString("kind", "")) ?: HostRecord.KIND_GATEWAY
                val fingerprint = if (obj.isNull("fingerprint")) null else obj.optString("fingerprint", "").takeIf { it.isNotBlank() }
                val lastUsedAt = obj.optLong("lastUsedAt", 0L)
                out.add(HostRecord(id, name, origin, kind, fingerprint, lastUsedAt))
            }
            out.distinctBy { it.origin }
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun save(records: List<HostRecord>) {
        val array = JSONArray()
        for (record in records) {
            val obj = JSONObject()
            obj.put("id", record.id)
            obj.put("name", record.name)
            obj.put("origin", record.origin)
            obj.put("kind", record.kind)
            if (record.fingerprint != null) obj.put("fingerprint", record.fingerprint)
            obj.put("lastUsedAt", record.lastUsedAt)
            array.put(obj)
        }
        prefs.edit().putString(KEY_HOSTS, array.toString()).apply()
    }

    private fun cleanName(raw: String?): String? =
        raw?.filterNot { it.isISOControl() }?.trim()?.take(80)?.takeIf { it.isNotEmpty() }

    private fun normalizeKind(raw: String?): String? =
        raw?.trim()?.lowercase()?.takeIf { it in HostRecord.KINDS }

    private fun stableId(origin: String): String =
        UUID.nameUUIDFromBytes(("dsh-carry:" + origin).toByteArray(Charsets.UTF_8)).toString()

    companion object {
        private const val PREFS_NAME = "dsh_carry_hosts"
        private const val KEY_HOSTS = "hosts_v1"
        private const val KEY_AUTO_CONNECT_LAST_HOST = "auto_connect_last_host"
    }
}
