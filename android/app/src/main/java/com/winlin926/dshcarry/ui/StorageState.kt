package com.winlin926.dshcarry.ui

import android.content.Context
import android.os.SystemClock
import android.widget.Toast
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.data.CacheSelection
import com.winlin926.dshcarry.data.CacheStorage
import com.winlin926.dshcarry.data.CacheUsage
import com.winlin926.dshcarry.data.HostStore
import com.winlin926.dshcarry.engine.GeckoRuntimeHolder
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch

internal class StorageState(private val app: Context, private val store: HostStore, private val scope: CoroutineScope) {
    private val storage = CacheStorage(app, store)
    var usage by mutableStateOf<CacheUsage?>(null)
        private set
    var busy by mutableStateOf(false)
        private set
    var failed by mutableStateOf(false)
        private set
    val clearing get() = busy && usage != null
    val bytes get() = lastBytes.takeIf { lastHostKey == hostKey() }

    private fun hostKey() = store.getAll().map { it.id to it.effectiveRoutes.map { route -> route.origin } }

    // Keep only a process-local number between visits. Opening Settings must not start Gecko.
    fun preview() {
        if (GeckoRuntimeHolder.isBridgeReady() && !fresh(hostKey())) refresh()
    }

    fun refresh() {
        if (busy || (usage != null && fresh(hostKey()))) return
        usage = null
        run { storage.measure() }
    }

    fun clear(selection: CacheSelection) {
        if (busy) return
        val before = requireNotNull(usage)
        lastBytes = null
        run { storage.clear(before, selection) }
    }

    private fun run(operation: suspend () -> CacheUsage) {
        busy = true
        failed = false
        scope.launch {
            val before = usage
            try {
                val after = operation()
                if (after.partial && after.totals.total == 0L) {
                    usage = null
                    failed = true
                } else usage = after
                lastBytes = after.totals.total.takeUnless { after.partial }
                lastHostKey = hostKey()
                updatedAt = SystemClock.elapsedRealtime()
                if (before != null) {
                    val size = formatCacheSize(before.totals.total - after.totals.total)
                    Toast.makeText(app, app.getString(R.string.storage_cleaned, size), Toast.LENGTH_SHORT).show()
                }
            } catch (_: Exception) {
                coroutineContext.ensureActive()
                failed = true
                lastBytes = null
                lastHostKey = null
                usage = null
                if (before != null) Toast.makeText(app, R.string.settings_clear_cache_failed, Toast.LENGTH_SHORT).show()
            } finally {
                busy = false
            }
        }
    }

    private companion object {
        var lastBytes: Long? = null
        var lastHostKey: List<Pair<String, List<String>>>? = null
        var updatedAt = 0L
        fun fresh(key: List<Pair<String, List<String>>>) =
            lastBytes != null && lastHostKey == key && SystemClock.elapsedRealtime() - updatedAt < 5_000
    }
}
