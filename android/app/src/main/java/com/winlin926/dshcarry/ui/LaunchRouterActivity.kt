package com.winlin926.dshcarry.ui

import android.app.Activity
import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import com.winlin926.dshcarry.data.HostStore
import com.winlin926.dshcarry.engine.BrowserEngineFactory
import com.winlin926.dshcarry.engine.LaunchTiming
import com.winlin926.dshcarry.net.HostUrlPolicy
import com.winlin926.dshcarry.net.LanPrefetch
import com.winlin926.dshcarry.net.RouteAccess
import com.winlin926.dshcarry.net.RouteReachabilityCache

/** Pure routing rule kept independent of Activity lifecycle for JVM tests. */
internal object LaunchRouterPolicy {
    /** Returns the origin to open immediately, or null when the host list should be shown. */
    fun autoConnectOrigin(
        autoConnect: Boolean,
        lastOrigin: String?,
        stayOnHostList: Boolean = false,
    ): String? {
        if (stayOnHostList) return null
        val origin = lastOrigin?.trim().orEmpty()
        return if (autoConnect && origin.isNotEmpty()) origin else null
    }
}

/**
 * Zero-UI launcher entry. Auto-connect routes straight to the session so cold launch never creates
 * HostListActivity or its Compose tree. Everything else falls through to the host list.
 */
class LaunchRouterActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        LaunchTiming.mark("launch_router_start")
        if (savedInstanceState != null) {
            finish()
            suppressTransition()
            return
        }
        // Re-tapping the icon while a session is already in this task should reveal that task.
        if (!isTaskRoot && intent?.action == Intent.ACTION_MAIN && intent?.hasCategory(Intent.CATEGORY_LAUNCHER) == true) {
            finish()
            suppressTransition()
            return
        }
        val store = HostStore(applicationContext)
        val recent = store.autoConnectHost()
        val origin = LaunchRouterPolicy.autoConnectOrigin(
            autoConnect = store.isAutoConnectLastHost(),
            lastOrigin = recent?.origin,
            stayOnHostList = store.shouldStayOnHostList(),
        )?.let { HostUrlPolicy.normalizeHostOrigin(it) }
        try {
            if (origin != null) {
                LaunchTiming.mark("launch_router_route", mapOf("target" to "session"))
                // Start the process-wide extension while Android launches the session Activity.
                BrowserEngineFactory.runtime(applicationContext)
                val networkState = LaunchTiming.detectNetworkState(applicationContext)
                val cachedEntry = RouteReachabilityCache.shared.get(origin, networkState)
                val skipLanForCachedVpn = networkState.needsVpnLanProbe() && cachedEntry == RouteReachabilityCache.Entry.Unreachable
                val rawCandidates = if (skipLanForCachedVpn) {
                    emptyList()
                } else {
                    LanEntryPolicy.selectCandidates(
                        record = recent,
                        currentOrigin = origin,
                        networkState = networkState,
                        pairingLaunch = false,
                    )
                }
                val cachedOrigin = (cachedEntry as? RouteReachabilityCache.Entry.Reachable)?.origin
                val eligibleCandidates = rawCandidates
                    .filter { !store.isRevoked(it) && RouteAccess.candidate(recent, it, store.findByOrigin(it)) }
                    .let { list ->
                        if (cachedOrigin != null && cachedOrigin in list) {
                            listOf(cachedOrigin) + list.filter { it != cachedOrigin }
                        } else {
                            list
                        }
                    }
                if (eligibleCandidates.isNotEmpty()) {
                    val budget = if (networkState.needsVpnLanProbe()) {
                        SessionLaunchPolicy.VPN_LAN_PROBE_TIMEOUT_MS
                    } else {
                        SessionLaunchPolicy.LAN_PROBE_TIMEOUT_MS
                    }
                    LaunchTiming.mark(
                        "lan_prefetch_start",
                        mapOf("candidates" to eligibleCandidates.size, "physical" to networkState.physical, "vpn" to networkState.vpn),
                    )
                    LanPrefetch.startCandidates(origin, eligibleCandidates, budget)
                }
                startActivity(
                    Intent(this, SessionWebViewActivity::class.java)
                        .putExtra(SessionWebViewActivity.EXTRA_ORIGIN, origin),
                )
            } else {
                LaunchTiming.mark("launch_router_route", mapOf("target" to "host_list"))
                startActivity(
                    Intent(this, HostListActivity::class.java)
                        .putExtra(HostListActivity.EXTRA_SKIP_AUTO_CONNECT, true),
                )
            }
        } catch (_: Exception) {
            // If routing fails, open the host list as the safe fallback.
            runCatching {
                startActivity(
                    Intent(this, HostListActivity::class.java)
                        .putExtra(HostListActivity.EXTRA_SKIP_AUTO_CONNECT, true),
                )
            }
        }
        finish()
        suppressTransition()
    }

    private fun suppressTransition() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            overrideActivityTransition(Activity.OVERRIDE_TRANSITION_OPEN, 0, 0)
            overrideActivityTransition(Activity.OVERRIDE_TRANSITION_CLOSE, 0, 0)
        } else {
            @Suppress("DEPRECATION")
            overridePendingTransition(0, 0)
        }
    }
}
