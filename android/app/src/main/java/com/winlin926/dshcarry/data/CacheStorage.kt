package com.winlin926.dshcarry.data

import android.content.Context
import com.winlin926.dshcarry.engine.StorageBridge
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.ui.SessionSnapshot
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import java.io.IOException

internal enum class CacheKind { WEB, OFFLINE, PREVIEW }

internal data class CacheSize(val web: Long = 0, val offline: Long = 0, val preview: Long = 0) {
    val total get() = web + offline + preview
    operator fun get(kind: CacheKind) = when (kind) {
        CacheKind.WEB -> web
        CacheKind.OFFLINE -> offline
        CacheKind.PREVIEW -> preview
    }

    operator fun plus(other: CacheSize) = CacheSize(web + other.web, offline + other.offline, preview + other.preview)
}

internal data class CacheOwner(val id: String?, val name: String?, val origins: Set<String>) {
    val shared get() = id == null
}

/** Route mode does not change ownership. Never collapse scheme or port into a hostname. */
internal fun cacheOwners(hosts: List<HostRecord>, storedOrigins: Set<String> = emptySet()): List<CacheOwner> {
    val owners = hosts.map { host ->
        CacheOwner(host.id, host.name, host.effectiveRoutes.mapTo(linkedSetOf()) { it.origin })
    }
    val counts = owners.flatMap { it.origins }.groupingBy { it }.eachCount()
    val shared = counts.filterValues { it > 1 }.keys + (storedOrigins - counts.keys)
    return owners.map { it.copy(origins = it.origins - shared) } + CacheOwner(null, null, shared)
}

internal data class CacheUsage(val byOwner: Map<CacheOwner, CacheSize>) {
    val totals = byOwner.values.fold(CacheSize(), CacheSize::plus)
    val origins get() = byOwner.keys.flatMapTo(linkedSetOf()) { it.origins }
    fun size(owner: CacheOwner?) = if (owner == null) totals else byOwner.getValue(owner)
}

internal data class CacheSelection(val owner: CacheOwner?, val kinds: Set<CacheKind>) {
    fun includes(item: CacheOwner) = owner == null || item == owner

    fun remaining(usage: CacheUsage) = CacheUsage(usage.byOwner.mapValues { (item, size) ->
        if (!includes(item)) size else CacheSize(
            if (CacheKind.WEB in kinds) 0 else size.web,
            if (CacheKind.OFFLINE in kinds) 0 else size.offline,
            if (CacheKind.PREVIEW in kinds) 0 else size.preview,
        )
    })
}

internal class CacheStorage(private val context: Context, private val store: HostStore) {
    suspend fun measure(): CacheUsage = withContext(Dispatchers.IO) {
        val hosts = store.getAll()
        val origins = hosts.flatMap { it.effectiveRoutes }.mapTo(linkedSetOf()) { it.origin }
        val sites = StorageBridge.manage(context, origins).getJSONArray("sites")
        val byOrigin = buildMap {
            for (i in 0 until sites.length()) {
                val site = sites.getJSONObject(i)
                put(site.getString("origin"), CacheSize(site.optLong("web", 0L).coerceAtLeast(0L), site.optLong("offline", 0L).coerceAtLeast(0L)))
            }
        }
        CacheUsage(cacheOwners(hosts, byOrigin.keys - "").associateWith { owner ->
            val base = if (owner.id == null) byOrigin.getValue("") else CacheSize(preview = SessionSnapshot.bytes(context, owner.id))
            owner.origins.fold(base) { size, origin -> size + byOrigin.getValue(origin) }
        })
    }

    // After confirmation, finish the whole selection even if Settings closes while Gecko replies.
    suspend fun clear(usage: CacheUsage, selection: CacheSelection) = withContext(Dispatchers.IO + NonCancellable) {
        val origins = usage.origins
        val owners = cacheOwners(store.getAll(), origins)
        if (usage.byOwner.keys != owners.toSet()) throw IOException("Computer routes changed")
        val selected = owners.filter(selection::includes)
        val web = CacheKind.WEB in selection.kinds
        val offline = CacheKind.OFFLINE in selection.kinds
        if (web || offline) {
            val targets = selected.flatMapTo(linkedSetOf()) { it.origins }
            // Gecko may have deleted the shell even if a different operation fails.
            if (web) AppCacheState.clearShellCachedOrigins(context, targets)
            StorageBridge.manage(context, origins, targets, web, offline, selected.any { it.shared })
        }
        if (CacheKind.PREVIEW in selection.kinds) {
            for (owner in selected) {
                val id = owner.id ?: continue
                if (!SessionSnapshot.delete(context, id)) throw IOException("Could not delete preview")
            }
        }
        selection.remaining(usage)
    }
}
