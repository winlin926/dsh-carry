package com.winlin926.dshcarry.data

import android.content.Context
import android.net.Uri
import com.winlin926.dshcarry.engine.GeckoRuntimeHolder
import com.winlin926.dshcarry.engine.ParkedSession
import com.winlin926.dshcarry.model.ConnectionMode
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
 * Authentication material is never serialized here.
 */
class HostStore(context: Context) {
    private val appContext = context.applicationContext
    private val prefs = appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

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
        if (!revoked) {
            prefs.edit().remove(key).apply()
            return
        }
        val host = findByOriginOrRoute(origin)
        val edit = prefs.edit().putBoolean(key, true)
        if (host != null) {
            host.effectiveRoutes().forEach { edit.putBoolean("revoked:${it.origin}", true) }
            clearPrivateData(host.id)
        }
        edit.apply()
    }

    /**
     * Clears revocation for [rawOrigin] and every route of the saved host it belongs to. Called when a
     * route is proven authorized again or a re-pairing succeeds, so stale `revoked:` markers never
     * exclude a freshly paired LAN route.
     */
    fun clearRevokedForHost(rawOrigin: String) {
        val origin = HostUrlPolicy.normalizeHostOrigin(rawOrigin) ?: return
        val edit = prefs.edit()
        for (item in revokedOriginsToClear(origin, findByOriginOrRoute(origin))) edit.remove("revoked:$item")
        edit.apply()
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
                    id = UUID.randomUUID().toString(),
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
        expected: HostRecord? = null,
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
            if (existing == null || (existing.fingerprint != null && existing.fingerprint != cleanFingerprint)) return@synchronized null
            if (expected != null && (existing != expected || !existing.allows(origin))) return@synchronized null
            val record = existing.copy(
                name = if (existing.customName) existing.name else cleanName ?: existing.name,
                kind = cleanKind ?: existing.kind,
                fingerprint = cleanFingerprint ?: existing.fingerprint,
                routes = if (cleanRoutes != null && existing.computerFingerprint != null) {
                    sanitizeRoutes(cleanRoutes + existing.routes.filter { it.type == HostRouteType.PUBLIC })
                } else cleanRoutes ?: existing.routes,
                minAppVersion = cleanMinApp ?: existing.minAppVersion,
                recommendedAppVersion = cleanRecApp ?: existing.recommendedAppVersion,
            )
            if (record != existing) {
                records[index] = record
                save(records)
            }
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

    fun setConnectionMode(id: String, mode: ConnectionMode): Boolean = synchronized(lock) {
        val records = load().toMutableList()
        val index = records.indexOfFirst { it.id == id }
        if (index < 0) return@synchronized false
        if (records[index].mode == mode) return@synchronized true
        ParkedSession.invalidate(id)
        RouteReachabilityCache.shared.invalidateHost(records[index].origin)
        records[index] = records[index].copy(mode = mode)
        save(records)
        true
    }

    /** Accept computer identity and LAN membership only from a paired HTTPS response. */
    internal fun bindComputer(host: HostRecord, fingerprint: String, lan: List<HostRoute>, signed: Boolean): HostRecord? = synchronized(lock) {
        val records = load().toMutableList()
        val index = records.indexOfFirst { it.id == host.id && it.origin == host.origin && it.fingerprint == host.fingerprint }
        val current = records.getOrNull(index) ?: return@synchronized null
        if (current.mode != ConnectionMode.AUTO || isRevoked(current.origin)) return@synchronized null
        if (current.kind != HostRecord.KIND_SERVICE && current.fingerprint != fingerprint) return@synchronized null
        val previous = records.firstOrNull {
            signed && it.id != host.id && it.computerFingerprint == fingerprint &&
                it.kind != HostRecord.KIND_SERVICE && current.kind != HostRecord.KIND_SERVICE
        }
        val routes = current.effectiveRoutes().filter { it.type != HostRouteType.LAN } + lan +
            previous?.effectiveRoutes().orEmpty().filter { it.type == HostRouteType.PUBLIC }
        val bound = current.copy(
            id = previous?.id ?: current.id,
            mode = previous?.mode ?: current.mode,
            name = if (previous?.customName == true) previous.name else current.name,
            customName = previous?.customName == true || current.customName,
            computerFingerprint = fingerprint,
            routes = sanitizeRoutes(routes),
        )
        records[index] = bound
        if (previous != null) records.remove(previous)
        save(records)
        bound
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
        clearPrivateData(id)
        for (origin in cleanupOrigins) {
            com.winlin926.dshcarry.net.BootstrapKeyStore.clear(origin)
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

    fun clearPrivateData(id: String) {
        ParkedSession.invalidate(id)
        ProtectedStorage(appContext).apply {
            remove("lan:$id")
            remove("page:$id")
        }
    }

    private fun clearCookiesForOrigin(origin: String) {
        GeckoRuntimeHolder.clearDataForOrigin(origin)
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
                        mode = ConnectionMode.fromWire(obj.optString("connectionMode")),
                        computerFingerprint = obj.optString("computerFingerprint", "").takeIf { it.isNotBlank() },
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
            obj.put("connectionMode", record.mode.wire)
            record.computerFingerprint?.let { obj.put("computerFingerprint", it) }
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

    companion object {
        private val lock = Any()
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
            return origins
        }
    }
}
