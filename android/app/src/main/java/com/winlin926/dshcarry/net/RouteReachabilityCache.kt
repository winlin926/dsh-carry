package com.winlin926.dshcarry.net

import com.winlin926.dshcarry.engine.NetworkState
import java.util.concurrent.ConcurrentHashMap

/**
 * Pure-JVM per-(hostOrigin, physical+vpn) LAN reachability cache.
 * Separating buckets by both physical transport and VPN flag prevents Wi-Fi+VPN and cellular+VPN
 * (or plain Wi-Fi vs VPN) from poisoning each other.
 */
internal class RouteReachabilityCache(
    private val ttlMs: Long = DEFAULT_TTL_MS,
    private val nowMs: () -> Long = { System.nanoTime() / 1_000_000L },
) {
    sealed interface Entry {
        data class Reachable(val origin: String) : Entry
        data object Unreachable : Entry
    }

    private data class Record(val entry: Entry, val recordedAtMs: Long)

    private val entries = ConcurrentHashMap<String, Record>()

    private fun key(hostOrigin: String, state: NetworkState): String {
        val norm = HostUrlPolicy.normalizeHostOrigin(hostOrigin) ?: hostOrigin.trim()
        return "$norm\u0000${state.cacheKey()}"
    }

    fun get(hostOrigin: String, state: NetworkState): Entry? {
        val k = key(hostOrigin, state)
        val rec = entries[k] ?: return null
        val age = nowMs() - rec.recordedAtMs
        if (age < 0L || age > ttlMs) {
            entries.remove(k, rec)
            return null
        }
        return rec.entry
    }

    fun recordReachable(hostOrigin: String, state: NetworkState, reachableOrigin: String) {
        val normTarget = HostUrlPolicy.normalizeHostOrigin(reachableOrigin) ?: return
        entries[key(hostOrigin, state)] = Record(Entry.Reachable(normTarget), nowMs())
    }

    fun recordUnreachable(hostOrigin: String, state: NetworkState) {
        entries[key(hostOrigin, state)] = Record(Entry.Unreachable, nowMs())
    }

    fun invalidateHost(hostOrigin: String) {
        val norm = HostUrlPolicy.normalizeHostOrigin(hostOrigin) ?: hostOrigin.trim()
        val prefix = "$norm\u0000"
        val it = entries.entries.iterator()
        while (it.hasNext()) {
            val e = it.next()
            if (e.key.startsWith(prefix) || (e.value.entry as? Entry.Reachable)?.origin == norm) {
                it.remove()
            }
        }
    }

    fun clear() {
        entries.clear()
    }

    companion object {
        const val DEFAULT_TTL_MS = 5 * 60 * 1_000L
        val shared = RouteReachabilityCache()
    }
}
