package com.winlin926.dshcarry.engine

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Handler
import android.os.SystemClock
import android.util.Log

/** Unified physical transport + VPN state shared across LaunchTiming, SessionNetworkMonitor, and JS bridge. */
data class NetworkState(
    val physical: String,
    val vpn: Boolean,
) {
    fun toJson(): String = """{"physical":"$physical","vpn":$vpn}"""

    /** Distinct cache bucket key separating plain and VPN-wrapped transports (e.g. wifi vs wifi+vpn vs cellular+vpn). */
    fun cacheKey(): String = if (vpn) "$physical+vpn" else physical

    /** Backward-compatible coarse transport label for older web bundles without getNetworkState(). */
    fun legacyType(): String = when {
        physical == "wifi" || physical == "ethernet" || physical == "cellular" -> physical
        vpn -> "vpn"
        else -> physical
    }

    fun isLocalPhysical(): Boolean = physical == "wifi" || physical == "ethernet"

    fun needsVpnLanProbe(): Boolean = vpn && (physical == "cellular" || physical == "unknown")

    companion object {
        val UNKNOWN = NetworkState("unknown", false)
        val NONE = NetworkState("none", false)

        fun fromLegacyType(raw: String?): NetworkState = when (raw?.trim()?.lowercase()) {
            "wifi" -> NetworkState("wifi", false)
            "ethernet" -> NetworkState("ethernet", false)
            "cellular" -> NetworkState("cellular", false)
            "vpn" -> NetworkState("unknown", true)
            "none" -> NONE
            else -> UNKNOWN
        }
    }
}

/** Main-thread default network observer. Signal LAN loss immediately and coalesce recovery. */
internal class SessionNetworkMonitor(
    context: Context,
    private val mainHandler: Handler,
    private val pauseLan: () -> Boolean,
    private val onChanged: (NetworkState) -> Unit,
) {
    companion object {
        private const val TAG = "DshCarryNetwork"
        internal const val NETWORK_DEBOUNCE_MS = 500L
    }

    private val connectivityManager: ConnectivityManager? by lazy {
        runCatching { context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager }.getOrNull()
    }
    private val networkDebouncer = NetworkChangeDebouncer(NETWORK_DEBOUNCE_MS)
    private var lastNetwork: Network? = null
    private var lanPaused = false
    private var networkCallbackRegistered = false
    private val emitNetworkChangedRunnable = Runnable { emitDebouncedNetworkChange() }
    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            val changed = lastNetwork != null && lastNetwork != network
            lastNetwork = network
            handleNetworkSignal(networkChanged = changed)
        }

        override fun onLost(network: Network) {
            // The default network may still be reported for a moment; treat losing it as offline
            // unless Android has already switched to another default network.
            val cm = connectivityManager
            val active = runCatching { cm?.activeNetwork }.getOrNull()
            val mask = if (cm == null) {
                NetworkChangePolicy.NONE
            } else if (active == null || active == network) {
                if (active == null) currentNetworkTransportMask(cm) else NetworkChangePolicy.NONE
            } else {
                currentNetworkTransportMask(cm)
            }
            handleNetworkSignal(mask)
        }

        override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
            handleNetworkSignal()
        }
    }

    fun currentState(): NetworkState = NetworkChangePolicy.state(currentNetworkTransportMask())

    fun currentType(): String = currentState().legacyType()

    fun resetPause() {
        lanPaused = false
    }

    fun start() {
        if (networkCallbackRegistered) return
        val cm = connectivityManager ?: return
        lastNetwork = runCatching { cm.activeNetwork }.getOrNull()
        networkDebouncer.baseline(currentNetworkTransportMask(cm))
        try {
            cm.registerDefaultNetworkCallback(networkCallback, mainHandler)
            networkCallbackRegistered = true
        } catch (error: Throwable) {
            Log.w(TAG, "Network monitor unavailable", error)
        }
    }

    fun stop() {
        mainHandler.removeCallbacks(emitNetworkChangedRunnable)
        networkDebouncer.cancel()
        if (!networkCallbackRegistered) return
        networkCallbackRegistered = false
        runCatching { connectivityManager?.unregisterNetworkCallback(networkCallback) }
            .onFailure { Log.w(TAG, "Failed to unregister network callback", it) }
    }

    private fun currentNetworkTransportMask(): Int {
        val cm = connectivityManager ?: return NetworkChangePolicy.NONE
        return currentNetworkTransportMask(cm)
    }

    private fun currentNetworkTransportMask(cm: ConnectivityManager): Int {
        val caps = runCatching { cm.getNetworkCapabilities(cm.activeNetwork) }.getOrNull()
            ?: return NetworkChangePolicy.NONE
        return NetworkChangePolicy.maskFromCapabilities(caps)
    }

    private fun handleNetworkSignal(mask: Int = currentNetworkTransportMask(), networkChanged: Boolean = false) {
        if (!networkCallbackRegistered) return
        if (networkDebouncer.onSignal(mask, SystemClock.elapsedRealtime(), networkChanged)) {
            // Pause known-offline LAN attempts before DSH's first retry. Keep the
            // normal stability window for waking a connection or probing cellular+VPN.
            if (!lanPaused && NetworkChangePolicy.shouldPauseLan(mask)) {
                lanPaused = pauseLan()
            }
            mainHandler.removeCallbacks(emitNetworkChangedRunnable)
            mainHandler.postDelayed(emitNetworkChangedRunnable, NETWORK_DEBOUNCE_MS)
        }
    }

    private fun emitDebouncedNetworkChange() {
        if (!networkCallbackRegistered) return
        val now = SystemClock.elapsedRealtime()
        if (!networkDebouncer.shouldEmit(now)) {
            if (networkDebouncer.isDirty()) {
                mainHandler.removeCallbacks(emitNetworkChangedRunnable)
                mainHandler.postDelayed(emitNetworkChangedRunnable, NETWORK_DEBOUNCE_MS)
            }
            return
        }
        networkDebouncer.consume()
        val mask = currentNetworkTransportMask()
        val state = NetworkChangePolicy.state(mask)
        lanPaused = NetworkChangePolicy.shouldPauseLan(mask)
        LaunchTiming.mark(
            "network_change",
            mapOf("type" to state.legacyType(), "physical" to state.physical, "vpn" to state.vpn),
        )
        onChanged(state)
    }
}

/** Bitmask of the transports backing the active default network. */
internal object NetworkChangePolicy {
    const val NONE = 0
    const val WIFI = 1
    const val CELLULAR = 2
    const val ETHERNET = 4
    const val VPN = 8
    const val OTHER = 16

    fun state(mask: Int): NetworkState {
        val physical = when {
            mask and WIFI != 0 -> "wifi"
            mask and ETHERNET != 0 -> "ethernet"
            mask and CELLULAR != 0 -> "cellular"
            mask == NONE -> "none"
            else -> "unknown"
        }
        return NetworkState(physical = physical, vpn = (mask and VPN) != 0)
    }

    fun maskFromCapabilities(caps: NetworkCapabilities): Int = mask(
        hasWifi = caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI),
        hasCellular = caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR),
        hasEthernet = caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET),
        hasVpn = caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN),
    )

    fun fromCapabilities(caps: NetworkCapabilities?): NetworkState =
        if (caps == null) NetworkState.NONE else state(maskFromCapabilities(caps))

    /**
     * Determines whether LAN traffic should be paused.
     * On cellular+VPN (or unknown+VPN), [lanReachableOverVpn] governs whether the VPN reaches the
     * private LAN (WireGuard/Tailscale -> false) or is a local proxy (Clash/AdGuard -> true).
     */
    fun shouldPauseLan(mask: Int, lanReachableOverVpn: Boolean? = null): Boolean {
        val st = state(mask)
        if (st.isLocalPhysical()) return false
        if (st.physical == "none") return true
        if (st.vpn) return lanReachableOverVpn == false
        return st.physical == "cellular"
    }

    fun needsVpnLanProbe(mask: Int): Boolean = state(mask).needsVpnLanProbe()

    /** Coarse transport label shared with legacy web boot scripts for network-aware route probing. */
    fun typeName(mask: Int): String = state(mask).legacyType()

    fun mask(hasWifi: Boolean, hasCellular: Boolean, hasEthernet: Boolean, hasVpn: Boolean): Int {
        var value = NONE
        if (hasWifi) value = value or WIFI
        if (hasCellular) value = value or CELLULAR
        if (hasEthernet) value = value or ETHERNET
        if (hasVpn) value = value or VPN
        return if (value == NONE) OTHER else value
    }
}

/**
 * Coalesces transport transitions into one notification once the network has been stable for [debounceMs].
 * The caller owns the timer and passes elapsed-realtime milliseconds.
 */
internal class NetworkChangeDebouncer(private val debounceMs: Long) {
    private var lastMask: Int? = null
    private var lastSignalAtMs: Long = 0L
    private var dirty = false

    fun baseline(mask: Int) {
        lastMask = mask
        lastSignalAtMs = 0L
        dirty = false
    }

    /** Returns true when the transport changed and the debounce window should be (re)scheduled. */
    fun onSignal(mask: Int, nowMs: Long, networkChanged: Boolean = false): Boolean {
        val previous = lastMask
        lastMask = mask
        if (previous == null || (previous == mask && !networkChanged)) return false
        lastSignalAtMs = nowMs
        dirty = true
        return true
    }

    fun isDirty(): Boolean = dirty

    fun shouldEmit(nowMs: Long): Boolean = dirty && nowMs - lastSignalAtMs >= debounceMs

    fun consume(): Boolean {
        val wasDirty = dirty
        dirty = false
        return wasDirty
    }

    fun cancel() {
        dirty = false
    }
}
