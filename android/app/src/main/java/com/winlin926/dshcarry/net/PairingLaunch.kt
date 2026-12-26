package com.winlin926.dshcarry.net

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import com.winlin926.dshcarry.data.HostStore
import com.winlin926.dshcarry.engine.GeckoRuntimeHolder
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRoute
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.ui.QrScanActivity
import com.winlin926.dshcarry.ui.SessionWebViewActivity
import kotlinx.coroutines.runBlocking

/** Zero-prompt first-scan race between the unified QR's LAN hint and public origin. */
internal object PairingLaunch {
    fun start(activity: Activity, link: HostUrlPolicy.PairingUrl) {
        val handler = Handler(Looper.getMainLooper())
        Thread({
            val winner = runBlocking { LanFastProbe.racePairing(link) }
            handler.post {
                if (activity.isFinishing || activity.isDestroyed) return@post
                prepare(activity.applicationContext, link, winner)
                val intent = Intent(activity, SessionWebViewActivity::class.java)
                    .putExtra(SessionWebViewActivity.EXTRA_PAIRING_URL, winner.url)
                    .putExtra(SessionWebViewActivity.EXTRA_HOST_ORIGIN, winner.hostOrigin ?: link.origin)
                activity.startActivity(intent)
                if (activity is QrScanActivity) activity.finish()
            }
        }, "dsh-pairing-race").apply { isDaemon = true }.start()
    }

    fun prepare(context: Context, link: HostUrlPolicy.PairingUrl, winner: PairingRaceWinner) {
        val hostOrigin = winner.hostOrigin ?: link.origin
        val lanHint = link.lanHint
        if (lanHint != null) {
            val store = HostStore(context)
            val kind = if (link.pairToken != null) HostRecord.KIND_GATEWAY else HostRecord.KIND_SERVICE
            store.applyDiscovery(
                rawOrigin = hostOrigin,
                name = null,
                kind = kind,
                fingerprint = winner.fingerprint,
                routes = listOf(
                    HostRoute(HostRouteType.PUBLIC, hostOrigin),
                    HostRoute(HostRouteType.LAN, lanHint),
                ),
            )
            store.clearRevokedForHost(hostOrigin)
        }
        if (winner.lanWon) {
            val spki = BootstrapKeyStore.getOrCreatePublicKeySpkiBase64(hostOrigin)
            if (spki.isNotEmpty()) GeckoRuntimeHolder.setPairingBootstrapKey(hostOrigin, spki)
        } else {
            BootstrapKeyStore.clear(hostOrigin)
            GeckoRuntimeHolder.setPairingBootstrapKey(hostOrigin, null)
        }
    }
}
