package com.winlin926.dshcarry.data

import android.content.Context
import com.winlin926.dshcarry.engine.GeckoRuntimeHolder
import com.winlin926.dshcarry.engine.ParkedSession
import com.winlin926.dshcarry.model.ConnectionMode
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRoute
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.model.RouteRequest
import com.winlin926.dshcarry.model.distinctRoutes
import com.winlin926.dshcarry.net.HostUrlPolicy
import com.winlin926.dshcarry.net.RouteReachabilityCache
import com.winlin926.dshcarry.net.RouteSamples
import com.winlin926.dshcarry.notify.NotificationMonitorService
import com.winlin926.dshcarry.notify.NotificationPrefs
import com.winlin926.dshcarry.ui.SessionSnapshot
import java.net.URI
import java.util.UUID

/**
 * SharedPreferences + JSON store for non-secret host metadata only.
 * Authentication material is never serialized here.
 */
class HostStore(context: Context) {
    private val appContext = context.applicationContext
    private val prefs = appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun getAll(): List<HostRecord> = synchronized(lock) {
        load().orEmpty().values.sortedWith(compareByDescending<HostRecord> { it.lastUsedAt }.thenBy { it.name.lowercase() })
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
        return resolveAutoConnect(explicit, hostsByOrigin().size)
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
        val toClearShell = linkedSetOf(origin)
        if (host != null) {
            host.effectiveRoutes.forEach {
                edit.putBoolean("revoked:${it.origin}", true)
                toClearShell.add(it.origin)
            }
            clearPrivateData(host.id)
        }
        AppCacheState.clearShellCachedOrigins(appContext, toClearShell)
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
        val hosts = getAll()
        val recent = hosts.firstOrNull() ?: return null
        if (!isRevoked(recent.origin)) return recent
        return hosts.firstOrNull {
            !recent.fingerprint.isNullOrBlank() && it.fingerprint == recent.fingerprint && !isRevoked(it.origin)
        }
    }

    fun findByOrigin(origin: String) = hostsByOrigin()[origin]

    /** Finds a saved host by its canonical origin or any advertised route origin. */
    fun findByOriginOrRoute(rawOrigin: String): HostRecord? {
        val origin = HostUrlPolicy.normalizeHostOrigin(rawOrigin) ?: return null
        return synchronized(lock) {
            val all = load() ?: return@synchronized null
            all[origin] ?: all.values.firstOrNull { record -> record.effectiveRoutes.any { it.origin == origin } }
        }
    }

    /** Only a new address or a verified pairing may create a record. */
    fun recordVisit(origin: String, create: Boolean): HostRecord? = synchronized(lock) {
        val records = load() ?: return@synchronized null
        val now = System.currentTimeMillis()
        val updated = records[origin]?.copy(lastUsedAt = now) ?: run {
            if (!create) return@synchronized null
            val name = URI(origin).host
            val kind = if (HostUrlPolicy.isPrivateOrLoopbackHost(name)) HostRecord.KIND_LAN else HostRecord.KIND_GATEWAY
            HostRecord(UUID.randomUUID().toString(), name, origin, kind, lastUsedAt = now)
        }
        save(records + (origin to updated))
        updated
    }

    /** Apply discovery metadata without ever touching cookies or secret fields. */
    fun applyDiscovery(
        origin: String,
        name: String?,
        kind: String?,
        fingerprint: String?,
        routes: List<HostRoute>? = null,
        minAppVersion: String? = null,
        recommendedAppVersion: String? = null,
        expected: HostRecord? = null,
        allowFingerprintChange: Boolean = false,
    ): HostRecord? {
        val cleanName = cleanName(name)
        val cleanKind = normalizeKind(kind)
        val cleanFingerprint = fingerprint
            ?.trim()
            ?.takeIf { it.isNotEmpty() && it.length <= 128 && it.none { c -> c.isISOControl() } }
        val cleanRoutes = routes?.takeIf { it.isNotEmpty() }
        val cleanMinApp = cleanVersion(minAppVersion)
        val cleanRecApp = cleanVersion(recommendedAppVersion)
        if (cleanName == null && cleanKind == null && cleanFingerprint == null && cleanRoutes == null && cleanMinApp == null && cleanRecApp == null) {
            return null
        }
        return synchronized(lock) {
            val records = load() ?: return@synchronized null
            val existing = records[origin] ?: return@synchronized null
            if (expected != null && !existing.canResume(expected, origin)) return@synchronized null
            val record = mergeDiscovery(
                existing, cleanName, cleanKind, cleanFingerprint, cleanRoutes, cleanMinApp, cleanRecApp,
                allowFingerprintChange,
            ) ?: return@synchronized null
            if (record != existing) save(records + (origin to record))
            record
        }
    }

    fun rename(id: String, rawName: String): Boolean {
        val name = cleanName(rawName) ?: return false
        return synchronized(lock) {
            val records = load() ?: return@synchronized false
            val host = records.values.firstOrNull { it.id == id } ?: return@synchronized false
            save(records + (host.origin to host.copy(name = name, customName = true)))
            true
        }
    }

    fun setConnectionMode(id: String, mode: ConnectionMode): Boolean {
        val updated = synchronized(lock) {
            val records = load() ?: return false
            val host = records.values.firstOrNull { it.id == id } ?: return false
            if (host.mode == mode) return true
            ParkedSession.invalidate(id)
            RouteReachabilityCache.shared.invalidateHost(host.origin)
            RouteSamples.shared.invalidateHost(id)
            val next = host.copy(mode = mode)
            save(records + (host.origin to next))
            next
        }
        syncNotificationTarget(updated)
        return true
    }

    private fun syncNotificationTarget(updated: HostRecord) {
        val notifyPrefs = NotificationPrefs(appContext)
        if (!notifyPrefs.getEnabled()) return
        when (val action = notificationActionForModeChange(notifyPrefs.getHostOrigin(), updated)) {
            NotificationModeAction.Keep -> Unit
            is NotificationModeAction.Switch -> {
                if (notifyPrefs.setTarget(action.origin, updated.name) &&
                    NotificationMonitorService.hasNotificationPermission(appContext)) {
                    NotificationMonitorService.start(appContext)
                }
            }
            NotificationModeAction.Stop -> NotificationMonitorService.stop(appContext)
        }
    }

    internal fun routeOwner(request: RouteRequest, target: String, discovering: Boolean = false): HostRecord? =
        hostsByOrigin().routeOwner(request, target, discovering)

    private fun Map<String, HostRecord>.routeOwner(request: RouteRequest, target: String, discovering: Boolean): HostRecord? {
        if (isRevoked(request.host.origin) || isRevoked(target)) return null
        return request.owner(this, target, discovering)
    }

    /** Recheck ownership after network I/O. Never hold the preferences lock while waiting for Gecko. */
    internal fun installRouteCookie(
        request: RouteRequest, target: String, credential: String, age: Int, discovering: Boolean = false,
    ) = routeOwner(request, target, discovering) != null && GeckoRuntimeHolder.setOriginCookie(target, credential, age)

    /** The stable pairing key and its original cookie survive address changes. Only proven routes enter the list. */
    internal fun rememberLan(request: RouteRequest, target: String): Boolean = synchronized(lock) {
        val records = load() ?: return false
        val current = records.routeOwner(request, target, discovering = true) ?: return false
        if (current.recoveredLan != target) save(records + (current.origin to current.copy(recoveredLan = target)))
        true
    }

    /** Accept computer identity and LAN membership only from a paired HTTPS response. */
    internal fun bindComputer(host: HostRecord, fingerprint: String, lan: List<HostRoute>, signed: Boolean): HostRecord? = synchronized(lock) {
        val records = load() ?: return@synchronized null
        val current = records[host.origin] ?: return@synchronized null
        if (current.id != host.id || current.fingerprint != host.fingerprint) return@synchronized null
        if (current.mode != ConnectionMode.AUTO || isRevoked(current.origin)) return@synchronized null
        if (current.kind != HostRecord.KIND_SERVICE && current.fingerprint != fingerprint) return@synchronized null
        val previous = records.values.firstOrNull {
            signed && it.id != host.id && it.computerFingerprint == fingerprint &&
                it.kind != HostRecord.KIND_SERVICE && current.kind != HostRecord.KIND_SERVICE
        }
        val routes = current.effectiveRoutes.filter { it.type != HostRouteType.LAN } + lan +
            previous?.effectiveRoutes.orEmpty().filter { it.type == HostRouteType.PUBLIC }
        val bound = current.copy(
            id = previous?.id ?: current.id,
            mode = previous?.mode ?: current.mode,
            name = if (previous?.customName == true) previous.name else current.name,
            customName = previous?.customName == true || current.customName,
            computerFingerprint = fingerprint,
            recoveredLan = current.recoveredLan.takeIf { current.computerFingerprint == fingerprint },
            routes = routes.distinctRoutes(),
        )
        val updated = records.toMutableMap()
        updated[bound.origin] = bound
        if (previous != null) updated.remove(previous.origin)
        save(updated)
        if (previous != null) {
            WallpaperStore(appContext).remove(current.id, mergedInto = previous.id)
            SessionSnapshot.delete(appContext, current.id)
        }
        bound
    }

    /**
     * Removes host metadata, clears cookies and revoked state for every route owned by this host,
     * invalidates route caches, and stops background monitoring if this host was the alert target.
     */
    fun delete(id: String): Boolean {
        val (cleanupOrigins, retainedHosts) = synchronized(lock) {
            val records = load() ?: return false
            val removed = records.values.firstOrNull { it.id == id } ?: return false
            val remaining = records - removed.origin
            save(remaining)
            val retained = remaining.values.flatMap { it.effectiveRoutes }.mapTo(hashSetOf()) { it.origin }
            originsToCleanupOnDelete(removed, retained) to retained.mapTo(hashSetOf()) { URI(it).host }
        }
        WallpaperStore(appContext).remove(id)
        clearPrivateData(id)
        AppCacheState.clearShellCachedOrigins(appContext, cleanupOrigins)
        for (origin in cleanupOrigins) {
            com.winlin926.dshcarry.net.BootstrapKeyStore.clear(origin)
            setRevoked(origin, false)
            GeckoRuntimeHolder.clearDataForOrigin(origin, retainedHosts)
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
        RouteSamples.shared.invalidateHost(id)
        SessionSnapshot.delete(appContext, id)
        ProtectedStorage(appContext).apply {
            remove("lan:$id")
            remove("page:$id")
        }
    }

    // All accesses hold lock. Other HostStore instances publish through the same preferences.
    private var cachedJson: String? = null
    private var cachedHosts: Map<String, HostRecord>? = emptyMap()

    private fun load(): Map<String, HostRecord>? {
        val raw = try { prefs.getString(KEY_HOSTS, null) } catch (_: ClassCastException) { return null }
        if (raw != cachedJson) {
            cachedHosts = decodeHosts(raw)
            cachedJson = raw
        }
        return cachedHosts
    }

    fun hostsByOrigin() = synchronized(lock) { load().orEmpty() }

    fun isReadable() = synchronized(lock) { load() != null }

    private fun save(records: Map<String, HostRecord>) {
        val raw = encodeHosts(records.values)
        prefs.edit().putString(KEY_HOSTS, raw).apply()
        cachedJson = raw
        cachedHosts = records
    }

    internal sealed interface NotificationModeAction {
        data object Keep : NotificationModeAction
        data class Switch(val origin: String) : NotificationModeAction
        data object Stop : NotificationModeAction
    }

    companion object {
        private val lock = Any()
        private const val PREFS_NAME = "dsh_carry_hosts"
        private const val KEY_HOSTS = "hosts_v1"
        private const val KEY_AUTO_CONNECT_LAST_HOST = "auto_connect_last_host"
        private const val KEY_STAY_ON_HOST_LIST = "stay_on_host_list"

        /** [explicit] is null until the user manually toggles the switch. */
        internal fun resolveAutoConnect(explicit: Boolean?, hostCount: Int): Boolean =
            explicit ?: (hostCount == 1)

        /** Collects all origins belonging exclusively to [removed] so deletion leaves no stale cookies or flags. */
        internal fun originsToCleanupOnDelete(
            removed: HostRecord,
            retained: Set<String>,
        ): Set<String> = removed.effectiveRoutes.mapTo(linkedSetOf()) { it.origin } - retained

        internal fun shouldStopNotificationsOnDelete(
            monitoredOrigin: String?,
            deletedOrigins: Set<String>,
        ): Boolean {
            val target = monitoredOrigin?.let { HostUrlPolicy.normalizeHostOrigin(it) } ?: return false
            return target in deletedOrigins
        }

        internal fun notificationActionForModeChange(
            monitoredOrigin: String?,
            updated: HostRecord,
        ): NotificationModeAction {
            val current = monitoredOrigin?.let { HostUrlPolicy.normalizeHostOrigin(it) } ?: return NotificationModeAction.Keep
            if (updated.effectiveRoutes.none { it.origin == current }) return NotificationModeAction.Keep
            if (updated.allows(current)) return NotificationModeAction.Keep
            val replacement = updated.allowedRoutes.firstOrNull()?.origin
            return if (replacement != null) NotificationModeAction.Switch(replacement) else NotificationModeAction.Stop
        }

        /** Every origin whose revocation marker becomes stale once [origin] is authorized again. */
        internal fun revokedOriginsToClear(origin: String, record: HostRecord?): Set<String> {
            val origins = record?.effectiveRoutes.orEmpty().mapTo(linkedSetOf()) { it.origin }
            HostUrlPolicy.normalizeHostOrigin(origin)?.let(origins::add)
            return origins
        }
    }
}
