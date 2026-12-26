package com.winlin926.dshcarry.data

import android.content.Context
import android.net.Uri
import com.winlin926.dshcarry.engine.BrowserEngineFactory
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRoute
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.model.effectiveRoutes
import com.winlin926.dshcarry.model.sanitizeRoutes
import com.winlin926.dshcarry.net.HostUrlPolicy
import com.winlin926.dshcarry.net.RouteReachabilityCache
import com.winlin926.dshcarry.notify.NotificationMonitorService
import com.winlin926.dshcarry.notify.NotificationPrefs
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

    /**
     * UI preference only; stored beside (never inside) the hosts JSON.
     * An explicit user choice (either on or off) is always honored. Until the user toggles it,
     * auto-connect defaults to on when exactly one computer is saved, off otherwise.
     */
    fun isAutoConnectLastHost(): Boolean {
        val explicit = if (prefs.contains(KEY_AUTO_CONNECT_LAST_HOST)) {
            prefs.getBoolean(KEY_AUTO_CONNECT_LAST_HOST, false)
        } else {
            null
        }
        val hostCount = synchronized(lock) { load().size }
        return resolveAutoConnect(explicit, hostCount)
    }

    fun setAutoConnectLastHost(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_AUTO_CONNECT_LAST_HOST, enabled).apply()
    }

    /** True after the user explicitly leaves a session for the host list, surviving task removal. */
    fun shouldStayOnHostList(): Boolean = prefs.getBoolean(KEY_STAY_ON_HOST_LIST, false)

    fun setStayOnHostList(stay: Boolean) {
        prefs.edit().putBoolean(KEY_STAY_ON_HOST_LIST, stay).apply()
    }

    fun isRevoked(origin: String): Boolean = prefs.getBoolean("revoked:$origin", false)

    fun setRevoked(origin: String, revoked: Boolean) {
        val key = "revoked:$origin"
        if (revoked) prefs.edit().putBoolean(key, true).apply() else prefs.edit().remove(key).apply()
    }

    /**
     * Clears revocation for [rawOrigin] and every route of the saved host it belongs to. Called when a
     * route is proven authorized again or a re-pairing succeeds, so stale `revoked:` markers never
     * exclude a freshly paired LAN route.
     */
    fun clearRevokedForHost(rawOrigin: String) {
        val origin = HostUrlPolicy.normalizeHostOrigin(rawOrigin) ?: return
        for (item in revokedOriginsToClear(origin, findByOriginOrRoute(origin))) setRevoked(item, false)
    }

    fun autoConnectHost(): HostRecord? {
        val recent = getAll().firstOrNull() ?: return null
        if (!isRevoked(recent.origin)) return recent
        return getAll().firstOrNull {
            !recent.fingerprint.isNullOrBlank() && it.fingerprint == recent.fingerprint && !isRevoked(it.origin)
        }
    }

    fun findByOrigin(rawOrigin: String): HostRecord? {
        val origin = HostUrlPolicy.normalizeHostOrigin(rawOrigin) ?: return null
        return synchronized(lock) { load().firstOrNull { it.origin == origin } }
    }

    /** Finds a saved host by its canonical origin or any advertised route origin. */
    fun findByOriginOrRoute(rawOrigin: String): HostRecord? {
        val origin = HostUrlPolicy.normalizeHostOrigin(rawOrigin) ?: return null
        return synchronized(lock) {
            val all = load()
            all.firstOrNull { it.origin == origin }
                ?: all.firstOrNull { record -> record.effectiveRoutes().any { it.origin == origin } }
        }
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
        routes: List<HostRoute>? = null,
        minAppVersion: String? = null,
        recommendedAppVersion: String? = null,
        now: Long = System.currentTimeMillis(),
    ): HostRecord? {
        val origin = HostUrlPolicy.normalizeHostOrigin(rawOrigin) ?: return null
        val cleanName = cleanName(name)
        val cleanKind = normalizeKind(kind)
        val cleanFingerprint = fingerprint
            ?.trim()
            ?.takeIf { it.isNotEmpty() && it.length <= 128 && it.none { c -> c.isISOControl() } }
        val cleanRoutes = sanitizeRoutes(routes).takeIf { it.isNotEmpty() }
        val cleanMinApp = cleanVersion(minAppVersion)
        val cleanRecApp = cleanVersion(recommendedAppVersion)
        if (cleanName == null && cleanKind == null && cleanFingerprint == null && cleanRoutes == null && cleanMinApp == null && cleanRecApp == null) {
            return null
        }
        return synchronized(lock) {
            val records = load().toMutableList()
            val index = records.indexOfFirst { it.origin == origin }
            val existing = records.getOrNull(index)
            val host = Uri.parse(origin).host ?: origin
            val record = if (existing != null) {
                existing.copy(
                    // Follow the computer's advertised alias until this phone explicitly renames it.
                    name = if (existing.customName) existing.name else cleanName ?: existing.name,
                    kind = cleanKind ?: existing.kind,
                    fingerprint = cleanFingerprint ?: existing.fingerprint,
                    routes = cleanRoutes ?: existing.routes,
                    minAppVersion = cleanMinApp ?: existing.minAppVersion,
                    recommendedAppVersion = cleanRecApp ?: existing.recommendedAppVersion,
                )
            } else {
                HostRecord(
                    id = stableId(origin),
                    name = cleanName ?: host,
                    origin = origin,
                    kind = cleanKind ?: if (HostUrlPolicy.isPrivateOrLoopbackHost(host)) HostRecord.KIND_LAN else HostRecord.KIND_GATEWAY,
                    fingerprint = cleanFingerprint,
                    lastUsedAt = now,
                    routes = cleanRoutes ?: emptyList(),
                    minAppVersion = cleanMinApp,
                    recommendedAppVersion = cleanRecApp,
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
            records[index] = records[index].copy(name = name, customName = true)
            save(records)
            true
        }
    }

    /** Saves a manual route preference for a host, or clears it back to automatic routing when null. */
    fun setPreferredRouteOrigin(id: String, rawOrigin: String?): Boolean {
        val normalized = if (rawOrigin.isNullOrBlank()) null else HostUrlPolicy.normalizeHostOrigin(rawOrigin) ?: return false
        return synchronized(lock) {
            val records = load().toMutableList()
            val index = records.indexOfFirst { it.id == id }
            if (index < 0) return@synchronized false
            records[index] = records[index].copy(preferredRouteOrigin = normalized)
            save(records)
            true
        }
    }

    /**
     * Removes host metadata, clears cookies and revoked state for every route owned by this host,
     * invalidates route caches, and stops background monitoring if this host was the alert target.
     */
    fun delete(id: String): Boolean {
        val cleanupOrigins = synchronized(lock) {
            val records = load().toMutableList()
            val index = records.indexOfFirst { it.id == id }
            if (index < 0) return@synchronized null
            val removed = records.removeAt(index)
            save(records)
            originsToCleanupOnDelete(removed, records)
        } ?: return false
        for (origin in cleanupOrigins) {
            setRevoked(origin, false)
            clearCookiesForOrigin(origin)
            RouteReachabilityCache.shared.invalidateHost(origin)
        }
        val notifyPrefs = NotificationPrefs(appContext)
        if (shouldStopNotificationsOnDelete(notifyPrefs.getHostOrigin(), cleanupOrigins)) {
            NotificationMonitorService.stop(appContext)
            notifyPrefs.clear()
        }
        return true
    }

    private fun clearCookiesForOrigin(origin: String) {
        BrowserEngineFactory.cookieStore(appContext).clearForOrigin(origin)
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
                val fallbackName = Uri.parse(origin).host ?: origin
                val name = cleanName(obj.optString("name", "")) ?: fallbackName
                // Records written before customName existed: only known auto-generated names are safe to refresh.
                val customName = if (obj.has("customName")) {
                    obj.optBoolean("customName", false)
                } else {
                    name != fallbackName && name != LEGACY_DISCOVERY_NAME
                }
                val kind = normalizeKind(obj.optString("kind", "")) ?: HostRecord.KIND_GATEWAY
                val fingerprint = if (obj.isNull("fingerprint")) null else obj.optString("fingerprint", "").takeIf { it.isNotBlank() }
                val lastUsedAt = obj.optLong("lastUsedAt", 0L)
                val routes = ArrayList<HostRoute>()
                obj.optJSONArray("routes")?.let { array ->
                    for (i in 0 until array.length()) {
                        val route = array.optJSONObject(i) ?: continue
                        val type = HostRouteType.fromWire(route.optString("type", "")) ?: continue
                        val routeOrigin = HostUrlPolicy.normalizeHostOrigin(route.optString("origin", "")) ?: continue
                        routes.add(HostRoute(type, routeOrigin))
                    }
                }
                val minAppVersion = if (obj.isNull("minAppVersion")) null else cleanVersion(obj.optString("minAppVersion", ""))
                val recommendedAppVersion = if (obj.isNull("recommendedAppVersion")) null else cleanVersion(obj.optString("recommendedAppVersion", ""))
                val preferredRouteOrigin = if (obj.isNull("preferredRouteOrigin")) {
                    null
                } else {
                    HostUrlPolicy.normalizeHostOrigin(obj.optString("preferredRouteOrigin", ""))
                }
                out.add(
                    HostRecord(
                        id = id,
                        name = name,
                        origin = origin,
                        kind = kind,
                        fingerprint = fingerprint,
                        lastUsedAt = lastUsedAt,
                        routes = sanitizeRoutes(routes),
                        customName = customName,
                        minAppVersion = minAppVersion,
                        recommendedAppVersion = recommendedAppVersion,
                        preferredRouteOrigin = preferredRouteOrigin,
                    ),
                )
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
            obj.put("customName", record.customName)
            if (record.fingerprint != null) obj.put("fingerprint", record.fingerprint)
            if (record.minAppVersion != null) obj.put("minAppVersion", record.minAppVersion)
            if (record.recommendedAppVersion != null) obj.put("recommendedAppVersion", record.recommendedAppVersion)
            if (record.preferredRouteOrigin != null) obj.put("preferredRouteOrigin", record.preferredRouteOrigin)
            obj.put("lastUsedAt", record.lastUsedAt)
            val routes = JSONArray()
            for (route in sanitizeRoutes(record.routes)) {
                routes.put(JSONObject().put("type", route.type.wire).put("origin", route.origin))
            }
            obj.put("routes", routes)
            array.put(obj)
        }
        prefs.edit().putString(KEY_HOSTS, array.toString()).apply()
    }

    private fun cleanName(raw: String?): String? =
        raw?.filterNot { it.isISOControl() }?.trim()?.take(80)?.takeIf { it.isNotEmpty() }

    private fun cleanVersion(raw: String?): String? =
        raw?.filterNot { it.isISOControl() }?.trim()?.take(64)?.takeIf { it.isNotEmpty() }

    private fun normalizeKind(raw: String?): String? =
        raw?.trim()?.lowercase()?.takeIf { it in HostRecord.KINDS }

    private fun stableId(origin: String): String =
        UUID.nameUUIDFromBytes(("dsh-carry:" + origin).toByteArray(Charsets.UTF_8)).toString()

    companion object {
        private const val PREFS_NAME = "dsh_carry_hosts"
        private const val KEY_HOSTS = "hosts_v1"
        private const val KEY_AUTO_CONNECT_LAST_HOST = "auto_connect_last_host"
        private const val KEY_STAY_ON_HOST_LIST = "stay_on_host_list"
        private const val LEGACY_DISCOVERY_NAME = "DeepSeek Harness"

        /** [explicit] is null until the user manually toggles the switch. */
        internal fun resolveAutoConnect(explicit: Boolean?, hostCount: Int): Boolean =
            explicit ?: (hostCount == 1)

        /** Collects all origins belonging exclusively to [removed] so deletion leaves no stale cookies or flags. */
        internal fun originsToCleanupOnDelete(
            removed: HostRecord,
            remaining: List<HostRecord>,
        ): Set<String> {
            val removedOrigins = LinkedHashSet<String>()
            HostUrlPolicy.normalizeHostOrigin(removed.origin)?.let { removedOrigins.add(it) }
            for (route in removed.effectiveRoutes()) {
                HostUrlPolicy.normalizeHostOrigin(route.origin)?.let { removedOrigins.add(it) }
            }
            removed.preferredRouteOrigin?.let { pref ->
                HostUrlPolicy.normalizeHostOrigin(pref)?.let { removedOrigins.add(it) }
            }
            if (remaining.isEmpty()) return removedOrigins
            val retained = HashSet<String>()
            for (other in remaining) {
                HostUrlPolicy.normalizeHostOrigin(other.origin)?.let { retained.add(it) }
                for (route in other.effectiveRoutes()) {
                    HostUrlPolicy.normalizeHostOrigin(route.origin)?.let { retained.add(it) }
                }
            }
            removedOrigins.removeAll(retained)
            // Always clean the removed host's own canonical origin (records are distinct by origin).
            HostUrlPolicy.normalizeHostOrigin(removed.origin)?.let { removedOrigins.add(it) }
            return removedOrigins
        }

        internal fun shouldStopNotificationsOnDelete(
            monitoredOrigin: String?,
            deletedOrigins: Set<String>,
        ): Boolean {
            val target = monitoredOrigin?.let { HostUrlPolicy.normalizeHostOrigin(it) } ?: return false
            return target in deletedOrigins
        }

        /** Every origin whose revocation marker becomes stale once [origin] is authorized again. */
        internal fun revokedOriginsToClear(origin: String, record: HostRecord?): Set<String> {
            val origins = LinkedHashSet<String>()
            HostUrlPolicy.normalizeHostOrigin(origin)?.let { origins.add(it) }
            if (record == null) return origins
            HostUrlPolicy.normalizeHostOrigin(record.origin)?.let { origins.add(it) }
            for (route in record.effectiveRoutes()) {
                HostUrlPolicy.normalizeHostOrigin(route.origin)?.let { origins.add(it) }
            }
            record.preferredRouteOrigin?.let { HostUrlPolicy.normalizeHostOrigin(it)?.let(origins::add) }
            return origins
        }
    }
}
