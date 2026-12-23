package com.winlin926.dshcarry.engine

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.os.Handler
import android.os.SystemClock
import android.util.Log

/** Main-thread default network observer. Signal LAN loss immediately and coalesce recovery. */
internal class SessionNetworkMonitor(
    context: Context,
    private val mainHandler: Handler,
    private val pauseLan: () -> Boolean,
    private val onChanged: (String) -> Unit,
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

    fun currentType() = NetworkChangePolicy.typeName(currentNetworkTransportMask())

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
        return NetworkChangePolicy.mask(
            hasWifi = caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI),
            hasCellular = caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR),
            hasEthernet = caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET),
            hasVpn = caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN),
        )
    }

    private fun handleNetworkSignal(mask: Int = currentNetworkTransportMask(), networkChanged: Boolean = false) {
        if (!networkCallbackRegistered) return
        if (networkDebouncer.onSignal(mask, SystemClock.elapsedRealtime(), networkChanged)) {
            // Pause known-offline LAN attempts before DSH's first retry. Keep the
            // normal stability window for waking a connection on the new network.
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
        lanPaused = NetworkChangePolicy.shouldPauseLan(mask)
        val type = NetworkChangePolicy.typeName(mask)
        LaunchTiming.mark("network_change", mapOf("type" to type))
        onChanged(type)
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

    /** Coarse transport label shared with the web boot script for network-aware route probing. */
    fun shouldPauseLan(mask: Int): Boolean = mask == NONE || mask == CELLULAR

    fun typeName(mask: Int): String = when {
        mask and VPN != 0 -> "vpn"
        mask and WIFI != 0 -> "wifi"
        mask and ETHERNET != 0 -> "ethernet"
        mask and CELLULAR != 0 -> "cellular"
        mask == NONE -> "none"
        else -> "unknown"
    }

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
