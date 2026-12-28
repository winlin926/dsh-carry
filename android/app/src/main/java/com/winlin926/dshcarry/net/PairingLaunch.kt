package com.winlin926.dshcarry.net

import android.app.Activity
import android.widget.Toast
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.data.HostStore
import com.winlin926.dshcarry.model.ConnectionMode
import android.content.Intent
import android.os.Handler
import android.os.Looper
import com.winlin926.dshcarry.engine.GeckoRuntimeHolder
import com.winlin926.dshcarry.ui.QrScanActivity
import com.winlin926.dshcarry.ui.SessionWebViewActivity
import kotlinx.coroutines.runBlocking

/** Zero-prompt first-scan race between the unified QR's LAN hint and public origin. */
internal object PairingLaunch {
    fun start(activity: Activity, link: HostUrlPolicy.PairingUrl) {
        val store = HostStore(activity)
        val record = store.findByOriginOrRoute(link.origin)
        // A QR fingerprint can restrict discovery. It never grants access or merges records.
        val previous = link.fingerprint?.let { fingerprint ->
            store.getAll().firstOrNull { it.computerFingerprint == fingerprint }
        }
        val mode = record?.mode ?: previous?.mode
        val lan = com.winlin926.dshcarry.ui.ConnectionPolicy.isLanOrigin(record, link.origin)
        if ((record != null && !record.allows(link.origin)) || (mode == ConnectionMode.LAN_ONLY && !lan) ||
            (mode == ConnectionMode.PUBLIC_ONLY && lan)) {
            Toast.makeText(activity, R.string.connection_unavailable, Toast.LENGTH_LONG).show()
            return
        }
        val allowed = if (mode == ConnectionMode.PUBLIC_ONLY) link.copy(lanHints = emptyList()) else link
        val handler = Handler(Looper.getMainLooper())
        Thread({
            val winner = runBlocking { LanFastProbe.racePairing(allowed) }
            val key = if (winner.lanWon) BootstrapKeyStore.getOrCreatePublicKeySpkiBase64(link.origin) else ""
            // If the keystore is unavailable, pair via the original HTTPS entry.
            val target = if (winner.lanWon && key.isEmpty()) link.url else winner.url
            handler.post {
                if (activity.isFinishing || activity.isDestroyed) return@post
                val intent = Intent(activity, SessionWebViewActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP)
                    .putExtra(SessionWebViewActivity.EXTRA_PAIRING_URL, if (key.isEmpty()) target else "$target&bootstrap=1")
                    .putExtra(SessionWebViewActivity.EXTRA_HOST_ORIGIN, winner.hostOrigin ?: link.origin)
                if (key.isNotEmpty()) {
                    intent.putExtra(SessionWebViewActivity.EXTRA_BOOTSTRAP_KEY, key)
                    intent.putExtra(SessionWebViewActivity.EXTRA_PAIRING_FINGERPRINT, winner.fingerprint)
                }
                activity.startActivity(intent)
                if (activity is QrScanActivity) activity.finish()
            }
        }, "dsh-pairing-race").apply { isDaemon = true }.start()
        GeckoRuntimeHolder.getOrCreate(activity.applicationContext)
    }
}
