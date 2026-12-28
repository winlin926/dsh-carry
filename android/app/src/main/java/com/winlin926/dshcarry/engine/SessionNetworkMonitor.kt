package com.winlin926.dshcarry.engine

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Handler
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

    fun shouldPauseLan(): Boolean = physical == "none" || (physical == "cellular" && !vpn)

    companion object {
        val UNKNOWN = NetworkState("unknown", false)
        val NONE = NetworkState("none", false)

        fun fromCapabilities(caps: NetworkCapabilities?): NetworkState {
            if (caps == null) return NONE
            val physical = when {
                caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
                caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
                caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
                else -> "unknown"
            }
            return NetworkState(physical, caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN))
        }
    }
}

/** Coalesce transient losses. Once Android supplies the replacement network, it can be probed. */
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

    private val connectivityManager = context.getSystemService(ConnectivityManager::class.java)
    private var lastNetwork: Network? = null
    private var lastState = NetworkState.UNKNOWN
    private var validated = false
    private var lanPaused = false
    private var registered = false
    private val emit = Runnable {
        val state = lastState
        lanPaused = state.shouldPauseLan()
        LaunchTiming.mark(
            "network_change",
            mapOf("type" to state.legacyType(), "physical" to state.physical, "vpn" to state.vpn),
        )
        onChanged(state)
    }
    private val callback = object : ConnectivityManager.NetworkCallback() {
        override fun onLost(network: Network) {
            if (network == lastNetwork) changed(null, null)
        }

        // API 26+ supplies capabilities immediately after onAvailable, including Wi-Fi to Wi-Fi changes.
        override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
            changed(network, networkCapabilities)
        }
    }

    private fun changed(network: Network?, caps: NetworkCapabilities?) {
        if (!registered) return
        val state = NetworkState.fromCapabilities(caps)
        val online = caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true
        val restored = online && !validated
        validated = online
        if (network == lastNetwork && state == lastState && !restored) return
        lastNetwork = network
        lastState = state
        if (!lanPaused && state.shouldPauseLan()) lanPaused = pauseLan()
        mainHandler.removeCallbacks(emit)
        if (state.physical == "none") mainHandler.postDelayed(emit, NETWORK_DEBOUNCE_MS)
        else mainHandler.post(emit)
    }

    fun currentState(): NetworkState {
        val cm = connectivityManager ?: return NetworkState.NONE
        return NetworkState.fromCapabilities(cm.getNetworkCapabilities(cm.activeNetwork))
    }

    fun resetPause() {
        lanPaused = false
    }

    fun start() {
        if (registered) return
        val cm = connectivityManager ?: return
        try {
            lastNetwork = cm.activeNetwork
            val caps = cm.getNetworkCapabilities(lastNetwork)
            lastState = NetworkState.fromCapabilities(caps)
            validated = caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true
            cm.registerDefaultNetworkCallback(callback, mainHandler)
            registered = true
        } catch (error: RuntimeException) {
            Log.w(TAG, "Network monitor unavailable", error)
        }
    }

    fun stop() {
        if (!registered) return
        registered = false
        mainHandler.removeCallbacks(emit)
        connectivityManager?.unregisterNetworkCallback(callback)
    }
}
