package com.winlin926.dshcarry.engine

import android.content.ComponentCallbacks2
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import com.winlin926.dshcarry.data.HostStore
import com.winlin926.dshcarry.model.HostRecord
import org.json.JSONObject
import org.mozilla.geckoview.AllowOrDeny
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.WebExtension

/** One inactive, detached tab. No view, Activity or Activity-bound delegate survives the handoff. */
internal class ParkedSession(
    private val store: HostStore,
    val record: HostRecord,
    val origin: String,
    val url: String,
    val session: GeckoSession,
    val extension: WebExtension,
    val port: WebExtension.Port,
    val canGoBack: Boolean,
    val keepScreenOn: Boolean,
    val transport: SessionTransport,
) : GeckoSession.ContentDelegate, GeckoSession.NavigationDelegate, WebExtension.PortDelegate {
    private val expires = SystemClock.elapsedRealtime() + RETENTION_MS

    override fun onCrash(session: GeckoSession) = discard(this)
    override fun onKill(session: GeckoSession) = discard(this)
    override fun onDisconnect(port: WebExtension.Port) = discard(this)
    override fun onPortMessage(message: Any, port: WebExtension.Port) {
        if (current !== this) return
        when ((message as? JSONObject)?.optString("type")) {
            "transportLost" -> transport.disconnected()
            "accessRevoked" -> {
                store.setRevoked(transport.origin ?: origin, true)
                discard(this)
            }
        }
    }
    override fun onLoadRequest(session: GeckoSession, request: GeckoSession.NavigationDelegate.LoadRequest) =
        GeckoResult.fromValue(AllowOrDeny.DENY)

    fun park() {
        clear()
        current = this
        session.navigationDelegate = this
        session.contentDelegate = this
        session.progressDelegate = null
        session.permissionDelegate = null
        session.promptDelegate = null
        session.selectionActionDelegate = null
        port.setDelegate(this)
        session.setPriorityHint(GeckoSession.PRIORITY_DEFAULT)
        session.setActive(false)
        handler.postDelayed(expire, RETENTION_MS)
    }

    companion object {
        internal const val RETENTION_MS = 20 * 60_000L
        private val handler by lazy { Handler(Looper.getMainLooper()) }
        private var current: ParkedSession? = null
        private val expire = Runnable { clear() }

        @Suppress("DEPRECATION")
        internal fun shouldClearOnTrimMemory(level: Int): Boolean =
            level >= ComponentCallbacks2.TRIM_MEMORY_BACKGROUND ||
                level == ComponentCallbacks2.TRIM_MEMORY_RUNNING_CRITICAL

        fun holds(origin: String) = current?.record?.origin == origin

        fun take(record: HostRecord?, store: HostStore): ParkedSession? {
            val tab = current ?: return null
            val entry = tab.transport.origin ?: tab.origin
            if (record == null || !record.canResume(tab.record, entry) || store.isRevoked(entry) ||
                tab.record.mode != record.mode || store.isRevoked(tab.origin) ||
                store.isRevoked(record.origin) || !tab.session.isOpen || SystemClock.elapsedRealtime() >= tab.expires) {
                clear()
                return null
            }
            current = null
            handler.removeCallbacks(expire)
            return tab
        }

        private fun discard(tab: ParkedSession) {
            if (current === tab) clear()
        }

        fun invalidate(hostId: String) {
            if (Looper.myLooper() == Looper.getMainLooper()) {
                if (current?.record?.id == hostId) clear()
            } else handler.post { invalidate(hostId) }
        }

        fun clear() {
            val tab = current ?: return
            current = null
            handler.removeCallbacks(expire)
            tab.transport.clear()
            runCatching { tab.port.disconnect() }
            runCatching { tab.session.close() }
        }
    }
}
