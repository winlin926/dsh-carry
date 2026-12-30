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
internal class CacheOwnership(hosts: List<HostRecord>) {
    private val computers = hosts.map { host ->
        CacheOwner(host.id, host.name, host.effectiveRoutes.mapTo(linkedSetOf()) { it.origin })
    }
    private val counts = computers.flatMap { it.origins }.groupingBy { it }.eachCount()
    val origins get() = counts.keys

    fun owners(stored: Set<String>): List<CacheOwner> {
        val shared = counts.filterValues { it > 1 }.keys + (stored - origins)
        return computers.map { it.copy(origins = it.origins - shared) } + CacheOwner(null, null, shared)
    }
}

internal data class CacheUsage(val byOwner: Map<CacheOwner, CacheSize>, val partial: Boolean = false) {
    val totals = byOwner.values.fold(CacheSize(), CacheSize::plus)
    val origins = byOwner.keys.flatMapTo(linkedSetOf()) { it.origins }
    fun size(owner: CacheOwner?) = if (owner == null) totals else byOwner.getValue(owner)

    fun selected(selection: CacheSelection, hosts: List<HostRecord>): Set<CacheOwner> {
        if (CacheOwnership(hosts).owners(origins).toSet() != byOwner.keys) throw IOException("Computer routes changed")
        return selection.owner?.let { setOf(it) } ?: byOwner.keys
    }

    fun remaining(selected: Set<CacheOwner>, kinds: Set<CacheKind>) = copy(byOwner = byOwner.mapValues { (item, size) ->
        if (item !in selected) size else CacheSize(
            if (CacheKind.WEB in kinds) 0 else size.web,
            if (CacheKind.OFFLINE in kinds) 0 else size.offline,
            if (CacheKind.PREVIEW in kinds) 0 else size.preview,
        )
    })
}

internal data class CacheSelection(val owner: CacheOwner?, val kinds: Set<CacheKind>)

internal class CacheStorage(private val context: Context, private val store: HostStore) {
    suspend fun measure(): CacheUsage = withContext(Dispatchers.IO) {
        val ownership = CacheOwnership(store.getAll())
        val result = StorageBridge.manage(context, ownership.origins)
        val sites = result.getJSONArray("sites")
        val byOrigin = buildMap {
            for (i in 0 until sites.length()) {
                val site = sites.getJSONObject(i)
                put(site.getString("origin"), CacheSize(web = site.getLong("web"), offline = site.getLong("offline")))
            }
        }
        val sizes = ownership.owners(byOrigin.keys - "").associateWith { owner ->
            val base = if (owner.id == null) byOrigin.getValue("") else CacheSize(preview = SessionSnapshot.bytes(context, owner.id))
            owner.origins.fold(base) { size, origin -> size + byOrigin.getValue(origin) }
        }
        CacheUsage(sizes, partial = result.optBoolean("partial"))
    }

    // After confirmation, finish the whole selection even if Settings closes while Gecko replies.
    suspend fun clear(usage: CacheUsage, selection: CacheSelection) = withContext(Dispatchers.IO + NonCancellable) {
        val selected = usage.selected(selection, store.getAll())
        val web = CacheKind.WEB in selection.kinds
        val offline = CacheKind.OFFLINE in selection.kinds
        if (web || offline) {
            val targets = selected.flatMapTo(linkedSetOf()) { it.origins }
            // Gecko may have deleted the shell even if a different operation fails.
            if (web) AppCacheState.clearShellCachedOrigins(context, targets)
            StorageBridge.manage(context, usage.origins, targets, web, offline, selected.any { it.shared })
        }
        if (CacheKind.PREVIEW in selection.kinds) {
            for (owner in selected) {
                val id = owner.id ?: continue
                if (!SessionSnapshot.delete(context, id)) throw IOException("Could not delete preview")
            }
        }
        usage.remaining(selected, selection.kinds)
    }
}
