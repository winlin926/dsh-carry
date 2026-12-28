package com.winlin926.dshcarry.engine

import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import java.util.UUID
import org.json.JSONObject
import org.mozilla.geckoview.AllowOrDeny
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.GeckoRuntime
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.WebExtension

/** The visible document never changes origin. Only a verified entry can open a transport tab.
 * The tab has its own first-party cookies and no access to the workspace's native delegate. */
internal class SessionTransport {
    var fingerprint: String? = null
    var origin by mutableStateOf<String?>(null)
        private set
    val lost get() = origin != null && active == null
    private var active: GeckoSession? = null
    private var pending: GeckoSession? = null
    private val handler = Handler(Looper.getMainLooper())

    fun cancel() {
        handler.removeCallbacksAndMessages(null)
        val tab = pending
        pending = null
        if (tab?.isOpen == true) tab.close()
    }

    fun clear() {
        cancel()
        disconnected()
        origin = null
        fingerprint = null
    }

    fun disconnected() {
        active?.takeIf { it.isOpen }?.close()
        active = null
    }

    fun move(
        runtime: GeckoRuntime,
        extension: WebExtension,
        workspace: WebExtension.Port,
        target: String,
        home: Boolean,
        lan: Boolean,
        current: () -> Boolean,
        complete: (Boolean) -> Unit,
    ) {
        cancel()
        val command = JSONObject().put("type", "switchEntry").put("lanEntry", lan)
        fun activate(tab: GeckoSession?) {
            if (!current() || runCatching { workspace.postMessage(command) }.isFailure) {
                cancel()
                complete(false)
                return
            }
            handler.removeCallbacksAndMessages(null)
            pending = null
            // The workspace disconnects the previous pipe when it receives this command.
            active = tab
            origin = if (home) null else target
            complete(true)
        }
        if (home) return activate(null)
        val url = "$target/rc/session-transport"
        val key = UUID.randomUUID().toString()
        command.put("key", key)
        val tab = GeckoSession()
        pending = tab
        fun fail() {
            if (pending !== tab) return
            cancel()
            complete(false)
        }
        tab.navigationDelegate = object : GeckoSession.NavigationDelegate {
            override fun onLoadRequest(session: GeckoSession, request: GeckoSession.NavigationDelegate.LoadRequest) =
                GeckoResult.fromValue(if (request.uri == url && !request.isRedirect) AllowOrDeny.ALLOW else AllowOrDeny.DENY)
        }
        tab.progressDelegate = object : GeckoSession.ProgressDelegate {
            override fun onPageStop(session: GeckoSession, success: Boolean) {
                if (!success) fail()
            }
        }
        tab.webExtensionController.setMessageDelegate(extension, object : WebExtension.MessageDelegate {
            override fun onConnect(port: WebExtension.Port) {
                if (pending !== tab || port.sender.url != url) {
                    port.disconnect()
                    return
                }
                port.setDelegate(object : WebExtension.PortDelegate {
                    override fun onPortMessage(message: Any, port: WebExtension.Port) {
                        if (pending !== tab) return
                        if ((message as? JSONObject)?.optString("fingerprint") != fingerprint) return fail()
                        tab.progressDelegate = null
                        tab.webExtensionController.setMessageDelegate(extension, null, "dshCarryRoute")
                        port.setDelegate(object : WebExtension.PortDelegate {
                            override fun onDisconnect(port: WebExtension.Port) {
                                if (tab.isOpen) tab.close()
                            }
                        })
                        activate(tab)
                    }
                    override fun onDisconnect(port: WebExtension.Port) = fail()
                })
                port.postMessage(JSONObject().put("key", key))
            }
        }, "dshCarryRoute")
        handler.postDelayed({ fail() }, 6_000L)
        tab.open(runtime)
        tab.loadUri(url)
    }
}
