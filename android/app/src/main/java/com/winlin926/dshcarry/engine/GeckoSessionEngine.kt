package com.winlin926.dshcarry.engine

import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.View
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import com.winlin926.dshcarry.BuildConfig
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.net.HostUrlPolicy
import com.winlin926.dshcarry.util.DeviceNameResolver
import org.json.JSONObject
import org.mozilla.geckoview.AllowOrDeny
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.GeckoSessionSettings
import org.mozilla.geckoview.GeckoView
import org.mozilla.geckoview.WebExtension
import org.mozilla.geckoview.WebRequestError
import org.mozilla.geckoview.WebResponse
import java.util.Locale
import java.util.concurrent.Executors

/**
 * GeckoView implementation of [SessionBrowserEngine] for the `gecko` flavor.
 * Only the primary session registers the built-in `dshCarryNative` message delegate;
 * popup sessions and PreviewActivity never receive it.
 */
internal class GeckoSessionEngine(
    private val activity: ComponentActivity,
    private val host: SessionEngineHost,
    backgroundColor: Int,
) : SessionBrowserEngine {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val runtime = BrowserEngineFactory.runtime(activity)
    // Use TextureView so Gecko stays synchronized with Compose imePadding / WindowInsets animations
    // instead of exposing SurfaceView black punch-hole frames when the soft keyboard dismisses.
    private val geckoView = GeckoView(activity).apply {
        setViewBackend(GeckoView.BACKEND_TEXTURE_VIEW)
    }
    private val session: GeckoSession
    private var canNavigateBack = false
    private var currentUrl: String? = null
    private var initialLoadTriggered = false
    private var bridgeReady = false
    private var pageStartedBeforeBridgeReady = false
    private var upstreamLoadStarted = false
    private var lanLoadStarted = false
    private var pendingLanOrigin: String? = null
    private var destroyed = false
    private var attachedExtension: WebExtension? = null
    private var activeBridgePort: WebExtension.Port? = null
    private var backRequestSeq = 0
    private var pendingBackId: String? = null
    private var pendingBackCallback: ((Boolean) -> Unit)? = null
    private var pendingBackTimeout: Runnable? = null
    private val userAgent = GeckoUserAgent.build(Build.VERSION.RELEASE, BuildConfig.VERSION_NAME)
    private val deviceName: String by lazy {
        runCatching { DeviceNameResolver.resolve(activity) }
            .getOrNull()
            ?.trim()
            ?.takeIf { it.isNotEmpty() }
            ?: Build.MODEL.orEmpty()
    }

    private var popupView: GeckoView? = null
    private var popupSession: GeckoSession? = null

    private var pendingFilePrompt: GeckoSession.PromptDelegate.FilePrompt? = null
    private var pendingFileResult: GeckoResult<GeckoSession.PromptDelegate.PromptResponse>? = null
    private var filePromptGeneration = 0
    private val fileStagingExecutor = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "dsh-carry-picked-files").apply { isDaemon = true }
    }

    private val connectivityManager: ConnectivityManager? by lazy {
        runCatching { activity.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager }.getOrNull()
    }
    private val networkDebouncer = NetworkChangeDebouncer(NETWORK_DEBOUNCE_MS)
    private var networkCallbackRegistered = false
    private var networkChangePending = false
    private val emitNetworkChangedRunnable = Runnable { emitDebouncedNetworkChange() }
    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            handleNetworkSignal()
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
    private val suspendSessionRunnable = Runnable {
        if (destroyed) return@Runnable
        session.setActive(false)
        popupSession?.setActive(false)
    }

    override val view: View
        get() = geckoView

    private val bridgePortDelegate = object : WebExtension.PortDelegate {
        override fun onPortMessage(message: Any, port: WebExtension.Port) {
            if (destroyed) return
            val senderUrl = port.sender.url ?: return
            if (!HostUrlPolicy.sameOrigin(senderUrl, host.expectedOrigin)) {
                port.disconnect()
                return
            }
            val payload = message as? JSONObject ?: return
            when (payload.optString("type")) {
                "setKeepScreenOn" -> {
                    host.applyKeepScreenOn(payload.optBoolean("enabled", false))
                }
                "openPreview" -> {
                    val raw = payload.optString("url", "").trim()
                    if (raw.isEmpty()) return
                    val target = if (raw.startsWith("/") && !raw.startsWith("//")) host.expectedOrigin + raw else raw
                    if (HostUrlPolicy.isWorkspacePreviewUrl(target, host.expectedOrigin)) {
                        host.openPreview(target)
                    }
                }
                "openHostList" -> {
                    host.returnToHostList(clearTask = true)
                }
                "setBackgroundNotifyEnabled" -> {
                    host.setBackgroundNotifyEnabled(payload.optBoolean("enabled", false))
                    pushBridgeState(port)
                }
                "reportBootState" -> {
                    val raw = if (payload.isNull("payload")) null else payload.optString("payload")
                    val state = BootStatePayload.parse(raw) ?: return
                    host.onBootState(state)
                }
                "reportLaunchTiming" -> {
                    val raw = if (payload.isNull("payload")) null else payload.optString("payload")
                    if (!raw.isNullOrBlank()) host.onLaunchTiming(raw)
                }
                "backResult" -> {
                    val id = payload.optString("id", "")
                    if (id.isNotEmpty() && id == pendingBackId) {
                        resolvePendingBack(payload.optBoolean("consumed", false))
                    }
                }
            }
        }

        override fun onDisconnect(port: WebExtension.Port) {
            if (activeBridgePort === port) {
                activeBridgePort = null
                resolvePendingBack(false)
            }
        }
    }

    private val bridgeMessageDelegate = object : WebExtension.MessageDelegate {
        override fun onConnect(port: WebExtension.Port) {
            if (destroyed) {
                port.disconnect()
                return
            }
            val senderUrl = port.sender.url
            if (senderUrl == null || !HostUrlPolicy.sameOrigin(senderUrl, host.expectedOrigin)) {
                port.disconnect()
                return
            }
            activeBridgePort = port
            port.setDelegate(bridgePortDelegate)
            val initMsg = JSONObject()
                .put("type", "init")
                .put("expectedOrigin", host.expectedOrigin)
                .put("bridgeVersion", 1)
                .put("platform", "android")
                .put("appVersion", host.appVersion)
                .put("deviceName", deviceName)
                .put("bgNotifyState", host.getBackgroundNotifyStateJson())
                .put("networkType", NetworkChangePolicy.typeName(currentNetworkTransportMask()))
            runCatching { port.postMessage(initMsg) }
            if (networkChangePending) {
                networkChangePending = false
                pushNetworkChanged(port)
            }
        }
    }

    init {
        geckoView.layoutParams = ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT,
        )
        geckoView.setBackgroundColor(backgroundColor)
        geckoView.coverUntilFirstPaint(backgroundColor)

        LaunchTiming.mark("session_create_start")
        session = GeckoSession(newSessionSettings())
        configureDelegates(session)
        LaunchTiming.mark("session_open_start")
        session.open(runtime)
        LaunchTiming.mark("session_open")
        geckoView.setSession(session)
        GeckoRuntimeHolder.trackOriginCookies(host.expectedOrigin)
        startNetworkMonitor()
    }

    private fun newSessionSettings(): GeckoSessionSettings = GeckoSessionSettings.Builder()
        .usePrivateMode(false)
        .allowJavascript(true)
        .viewportMode(GeckoSessionSettings.VIEWPORT_MODE_MOBILE)
        .userAgentMode(GeckoSessionSettings.USER_AGENT_MODE_MOBILE)
        .userAgentOverride(userAgent)
        .build()

    private fun configureDelegates(target: GeckoSession) {
        target.navigationDelegate = object : GeckoSession.NavigationDelegate {
            override fun onCanGoBack(session: GeckoSession, canGoBack: Boolean) {
                canNavigateBack = canGoBack
            }

            override fun onLocationChange(
                session: GeckoSession,
                url: String?,
                perms: MutableList<GeckoSession.PermissionDelegate.ContentPermission>,
                hasUserGesture: Boolean,
            ) {
                currentUrl = url
                if (url != null) {
                    host.onLanding(url)
                    if (HostUrlPolicy.sameOrigin(url, host.expectedOrigin)) {
                        GeckoRuntimeHolder.trackOriginCookies(host.expectedOrigin)
                    }
                }
            }

            override fun onLoadRequest(
                session: GeckoSession,
                request: GeckoSession.NavigationDelegate.LoadRequest,
            ): GeckoResult<AllowOrDeny>? {
                // Only intercept top-level navigations; allow same-page subframes.
                if (request.target == GeckoSession.NavigationDelegate.TARGET_WINDOW_NEW) {
                    return GeckoResult.fromValue(AllowOrDeny.ALLOW)
                }
                if (request.isRedirect && request.uri == "about:blank") {
                    return GeckoResult.fromValue(AllowOrDeny.ALLOW)
                }
                val uri = Uri.parse(request.uri)
                val scheme = uri.scheme?.lowercase(Locale.ROOT)
                if (scheme == "about" || scheme == "blob" || scheme == "data") {
                    if (scheme == "blob" && !isAllowedBlob(request.uri)) {
                        return GeckoResult.fromValue(AllowOrDeny.DENY)
                    }
                    return GeckoResult.fromValue(AllowOrDeny.ALLOW)
                }
                if (scheme != "http" && scheme != "https") {
                    if (scheme in EngineSchemes.SAFE_EXTERNAL_SCHEMES) host.openExternalScheme(uri)
                    return GeckoResult.fromValue(AllowOrDeny.DENY)
                }
                if (!HostUrlPolicy.sameOrigin(request.uri, host.expectedOrigin)) {
                    host.openExternalUrl(uri)
                    return GeckoResult.fromValue(AllowOrDeny.DENY)
                }
                if (HostUrlPolicy.isWorkspacePreviewUrl(request.uri, host.expectedOrigin)) {
                    if (!host.openPreview(request.uri)) host.openExternalUrl(uri)
                    return GeckoResult.fromValue(AllowOrDeny.DENY)
                }
                return GeckoResult.fromValue(AllowOrDeny.ALLOW)
            }

            override fun onSubframeLoadRequest(
                session: GeckoSession,
                request: GeckoSession.NavigationDelegate.LoadRequest,
            ): GeckoResult<AllowOrDeny>? = GeckoResult.fromValue(AllowOrDeny.ALLOW)

            override fun onNewSession(session: GeckoSession, uri: String): GeckoResult<GeckoSession>? {
                if (uri.isEmpty() || uri == "about:blank" || isAllowedBlob(uri)) {
                    return GeckoResult.fromValue(createPopupSession())
                }
                val parsed = Uri.parse(uri)
                val scheme = parsed.scheme?.lowercase(Locale.ROOT)
                if (scheme == "http" || scheme == "https") {
                    // Cross-origin new-window links (including GitHub) leave through the system browser.
                    if (HostUrlPolicy.sameOrigin(uri, host.expectedOrigin) &&
                        HostUrlPolicy.isWorkspacePreviewUrl(uri, host.expectedOrigin)
                    ) {
                        if (!host.openPreview(uri)) host.openExternalUrl(parsed)
                    } else {
                        host.openExternalUrl(parsed)
                    }
                }
                return null
            }

            override fun onLoadError(
                session: GeckoSession,
                uri: String?,
                error: WebRequestError,
            ): GeckoResult<String>? {
                if (error.category == WebRequestError.ERROR_CATEGORY_SECURITY) {
                    // Security invariant: never bypass TLS/certificate errors.
                    host.onSslError()
                } else {
                    host.onPageError(activity.getString(R.string.session_error_load_failed, error.code))
                }
                return null
            }
        }

        target.contentDelegate = object : GeckoSession.ContentDelegate {
            override fun onTitleChange(session: GeckoSession, title: String?) {
                host.onPageTitle(title)
            }

            override fun onExternalResponse(session: GeckoSession, response: WebResponse) {
                val contentDisposition = response.headers.entries
                    .firstOrNull { it.key.equals("content-disposition", ignoreCase = true) }
                    ?.value
                val contentType = response.headers.entries
                    .firstOrNull { it.key.equals("content-type", ignoreCase = true) }
                    ?.value
                    ?.substringBefore(';')
                    ?.trim()
                    ?.takeIf { it.isNotEmpty() }
                host.handleDownload(
                    url = response.uri,
                    userAgent = null,
                    contentDisposition = contentDisposition,
                    mimetype = contentType,
                )
            }
        }

        target.progressDelegate = object : GeckoSession.ProgressDelegate {
            override fun onPageStart(session: GeckoSession, url: String) {
                if (url == "about:blank") return
                if (!bridgeReady) pageStartedBeforeBridgeReady = true
                LaunchTiming.mark("page_started", mapOf("url" to url.substringBefore('?').take(160)))
                host.onPageStarted(url)
            }

            override fun onPageStop(session: GeckoSession, success: Boolean) {
                if (currentUrl == "about:blank") return
                LaunchTiming.mark("page_finished", mapOf("success" to success))
                host.onPageFinished(success)
                if (!success) return
                val url = currentUrl ?: return
                host.onLanding(url)
                if (HostUrlPolicy.sameOrigin(url, host.expectedOrigin)) {
                    GeckoRuntimeHolder.trackOriginCookies(host.expectedOrigin)
                }
            }
        }

        target.promptDelegate = object : GeckoSession.PromptDelegate {
            override fun onFilePrompt(
                session: GeckoSession,
                prompt: GeckoSession.PromptDelegate.FilePrompt,
            ): GeckoResult<GeckoSession.PromptDelegate.PromptResponse>? {
                filePromptGeneration++
                pendingFileResult?.complete(pendingFilePrompt?.dismiss())
                val result = GeckoResult<GeckoSession.PromptDelegate.PromptResponse>()
                pendingFilePrompt = prompt
                pendingFileResult = result

                val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    val mimeTypes = prompt.mimeTypes?.filter { it.isNotBlank() }.orEmpty()
                    when (mimeTypes.size) {
                        0 -> type = "*/*"
                        1 -> type = mimeTypes[0]
                        else -> {
                            type = "*/*"
                            putExtra(Intent.EXTRA_MIME_TYPES, mimeTypes.toTypedArray())
                        }
                    }
                    if (prompt.type == GeckoSession.PromptDelegate.FilePrompt.Type.MULTIPLE) {
                        putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                    }
                }
                if (!host.launchFileChooser(intent)) {
                    pendingFilePrompt = null
                    pendingFileResult = null
                    result.complete(prompt.dismiss())
                }
                return result
            }
        }

        target.permissionDelegate = object : GeckoSession.PermissionDelegate {
            override fun onContentPermissionRequest(
                session: GeckoSession,
                perm: GeckoSession.PermissionDelegate.ContentPermission,
            ): GeckoResult<Int>? {
                val sameOrigin = HostUrlPolicy.sameOrigin(perm.uri, host.expectedOrigin)
                val decision = if (sameOrigin && (
                        perm.permission == GeckoSession.PermissionDelegate.PERMISSION_AUTOPLAY_AUDIBLE ||
                            perm.permission == GeckoSession.PermissionDelegate.PERMISSION_AUTOPLAY_INAUDIBLE ||
                            perm.permission == GeckoSession.PermissionDelegate.PERMISSION_STORAGE_ACCESS
                        )
                ) {
                    GeckoSession.PermissionDelegate.ContentPermission.VALUE_ALLOW
                } else {
                    GeckoSession.PermissionDelegate.ContentPermission.VALUE_DENY
                }
                return GeckoResult.fromValue(decision)
            }
        }
    }

    private fun createPopupSession(): GeckoSession {
        dismissPopup()
        val popup = GeckoSession(newSessionSettings())
        // Deliberately NO bridge message delegate on popup sessions.
        popup.navigationDelegate = object : GeckoSession.NavigationDelegate {
            override fun onLoadRequest(
                session: GeckoSession,
                request: GeckoSession.NavigationDelegate.LoadRequest,
            ): GeckoResult<AllowOrDeny>? {
                val url = request.uri
                if (url == "about:blank" || isAllowedBlob(url)) {
                    return GeckoResult.fromValue(AllowOrDeny.ALLOW)
                }
                val uri = Uri.parse(url)
                val scheme = uri.scheme?.lowercase(Locale.ROOT)
                if (scheme == "http" || scheme == "https") {
                    if (HostUrlPolicy.sameOrigin(url, host.expectedOrigin) &&
                        HostUrlPolicy.isWorkspacePreviewUrl(url, host.expectedOrigin)
                    ) {
                        if (!host.openPreview(url)) host.openExternalUrl(uri)
                    } else {
                        host.openExternalUrl(uri)
                    }
                }
                mainHandler.post { dismissPopup() }
                return GeckoResult.fromValue(AllowOrDeny.DENY)
            }

            override fun onLoadError(
                session: GeckoSession,
                uri: String?,
                error: WebRequestError,
            ): GeckoResult<String>? {
                if (error.category == WebRequestError.ERROR_CATEGORY_SECURITY) {
                    mainHandler.post { dismissPopup() }
                }
                return null
            }
        }
        popup.contentDelegate = object : GeckoSession.ContentDelegate {
            override fun onCloseRequest(session: GeckoSession) {
                mainHandler.post { dismissPopup() }
            }
        }
        popup.open(runtime)
        val pv = GeckoView(activity).apply {
            fitsSystemWindows = true
            setBackgroundColor(Color.WHITE)
            setSession(popup)
        }
        popupSession = popup
        popupView = pv
        val contentRoot = activity.findViewById<ViewGroup>(android.R.id.content)
        contentRoot.addView(
            pv,
            ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT),
        )
        return popup
    }

    override fun setBackgroundColor(color: Int) {
        geckoView.setBackgroundColor(color)
    }

    override fun ensureLayoutParams() {
        val lp = geckoView.layoutParams
        if (lp == null || lp.width != ViewGroup.LayoutParams.MATCH_PARENT || lp.height != ViewGroup.LayoutParams.MATCH_PARENT) {
            geckoView.layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
        }
    }

    override fun loadInitial() {
        if (initialLoadTriggered) return
        initialLoadTriggered = true
        LaunchTiming.mark("load_initial")
        // Install the bridge extension and decide the route in parallel. The public line starts
        // loading immediately; if the page begins before the extension is ready it is reloaded once
        // with the bridge attached. A verified LAN entry waits for the extension so content.js is
        // present from document_start on the fast local load.
        GeckoRuntimeHolder.ensureBridgeExtension(activity) { extension ->
            if (destroyed) return@ensureBridgeExtension
            if (extension != null) {
                attachedExtension = extension
                session.webExtensionController.setMessageDelegate(extension, bridgeMessageDelegate, BRIDGE_NAME)
            } else {
                Log.w(TAG, "Proceeding without native bridge extension")
            }
            bridgeReady = extension != null
            if (bridgeReady && pageStartedBeforeBridgeReady && !lanLoadStarted) {
                pageStartedBeforeBridgeReady = false
                LaunchTiming.mark("reload_for_bridge")
                session.reload()
            }
            val lan = pendingLanOrigin
            if (bridgeReady && lan != null) startLanLoad(lan)
        }
        if (host.lanEntryTarget == null) {
            startUpstreamLoad()
        } else {
            Thread({
                val lan = host.awaitLanEntry(1200L)
                mainHandler.post {
                    if (destroyed) return@post
                    if (lan != null) {
                        pendingLanOrigin = lan
                        if (bridgeReady) startLanLoad(lan)
                    } else {
                        startUpstreamLoad()
                    }
                }
            }, "dsh-lan-decision").apply { isDaemon = true }.start()
        }
    }

    private fun startUpstreamLoad() {
        if (destroyed || upstreamLoadStarted || lanLoadStarted) return
        upstreamLoadStarted = true
        LaunchTiming.mark("load_uri", mapOf("target" to "upstream"))
        session.loadUri(host.initialUrl)
    }

    private fun startLanLoad(lanOrigin: String) {
        if (destroyed || lanLoadStarted || upstreamLoadStarted) return
        lanLoadStarted = true
        LaunchTiming.mark("lan_cookie_mirror_start", mapOf("from" to host.expectedOrigin, "to" to lanOrigin))
        Thread({
            val started = SystemClock.elapsedRealtime()
            val copied = GeckoRuntimeHolder.mirrorCookie(host.expectedOrigin, lanOrigin, 450L)
            val elapsed = SystemClock.elapsedRealtime() - started
            mainHandler.post {
                if (destroyed) return@post
                if (copied) {
                    host.useLanEntry(lanOrigin)
                    LaunchTiming.mark(
                        "load_uri",
                        mapOf("target" to "lan", "origin" to lanOrigin, "cookieMirrorMs" to elapsed),
                    )
                    session.loadUri(host.initialUrl)
                } else {
                    LaunchTiming.mark("lan_entry_aborted", mapOf("reason" to "cookie_mirror_failed", "elapsedMs" to elapsed))
                    lanLoadStarted = false
                    startUpstreamLoad()
                }
            }
        }, "dsh-lan-cookie").apply { isDaemon = true }.start()
    }

    override fun reloadOrLoadInitial() {
        if (currentUrl != null) {
            session.reload()
        } else {
            initialLoadTriggered = false
            loadInitial()
        }
    }

    override fun loadUrl(url: String) {
        if (destroyed) return
        LaunchTiming.mark("load_url", mapOf("url" to url.substringBefore('?').take(160)))
        session.loadUri(url)
    }

    override fun canGoBack(): Boolean = canNavigateBack

    override fun goBack() {
        session.goBack()
    }

    override fun dispatchBackToWeb(timeoutMs: Long, onResult: (Boolean) -> Unit) {
        val port = activeBridgePort
        if (destroyed || port == null) {
            onResult(false)
            return
        }
        // Supersede any in-flight request without firing fallback navigation for the older press.
        clearPendingBack()
        val id = "back-${++backRequestSeq}"
        pendingBackId = id
        pendingBackCallback = onResult
        val timeout = Runnable {
            if (pendingBackId == id) resolvePendingBack(false)
        }
        pendingBackTimeout = timeout
        mainHandler.postDelayed(timeout, timeoutMs.coerceIn(40L, 500L))
        val sent = runCatching {
            port.postMessage(JSONObject().put("type", "backPress").put("id", id))
            true
        }.getOrDefault(false)
        if (!sent && pendingBackId == id) {
            resolvePendingBack(false)
        }
    }

    private fun clearPendingBack() {
        pendingBackTimeout?.let { mainHandler.removeCallbacks(it) }
        pendingBackTimeout = null
        pendingBackId = null
        pendingBackCallback = null
    }

    private fun resolvePendingBack(consumed: Boolean) {
        val cb = pendingBackCallback ?: return
        clearPendingBack()
        cb(consumed)
    }

    override fun hasPopup(): Boolean = popupSession != null

    override fun dismissPopup() {
        val pv = popupView
        val ps = popupSession
        popupView = null
        popupSession = null
        if (pv != null) {
            (pv.parent as? ViewGroup)?.removeView(pv)
            runCatching { pv.releaseSession() }
        }
        if (ps != null) {
            runCatching {
                ps.stop()
                ps.close()
            }
        }
    }

    override fun deliverFileChooserResult(resultCode: Int, data: Intent?) {
        val prompt = pendingFilePrompt ?: return
        val result = pendingFileResult ?: return
        if (resultCode != ComponentActivity.RESULT_OK || data == null) {
            pendingFilePrompt = null
            pendingFileResult = null
            result.complete(prompt.dismiss())
            return
        }
        val uris = ArrayList<Uri>()
        val clip = data.clipData
        if (clip != null) {
            for (i in 0 until clip.itemCount) {
                clip.getItemAt(i).uri?.let { uris.add(it) }
            }
        } else {
            data.data?.let { uris.add(it) }
        }
        if (uris.isEmpty()) {
            pendingFilePrompt = null
            pendingFileResult = null
            result.complete(prompt.dismiss())
            return
        }
        val generation = filePromptGeneration
        fileStagingExecutor.execute {
            val staged = runCatching { PickedFileStager(activity.applicationContext).stage(uris) }
                .getOrDefault(emptyList())
            mainHandler.post {
                if (destroyed || generation != filePromptGeneration) return@post
                pendingFilePrompt = null
                pendingFileResult = null
                val response = if (staged.isEmpty()) {
                    prompt.dismiss()
                } else {
                    prompt.confirm(activity.applicationContext, staged.toTypedArray())
                }
                result.complete(response)
            }
        }
    }

    override fun notifyStateChanged() {
        val port = activeBridgePort ?: return
        mainHandler.post {
            if (!destroyed) pushBridgeState(port)
        }
    }

    private fun pushBridgeState(port: WebExtension.Port) {
        val msg = JSONObject()
            .put("type", "state")
            .put("bgNotifyState", host.getBackgroundNotifyStateJson())
        runCatching { port.postMessage(msg) }
    }

    private fun startNetworkMonitor() {
        if (destroyed || networkCallbackRegistered) return
        val cm = connectivityManager ?: return
        networkDebouncer.baseline(currentNetworkTransportMask(cm))
        try {
            cm.registerDefaultNetworkCallback(networkCallback, mainHandler)
            networkCallbackRegistered = true
        } catch (error: Throwable) {
            Log.w(TAG, "Network monitor unavailable", error)
        }
    }

    private fun stopNetworkMonitor() {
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

    private fun handleNetworkSignal(mask: Int = currentNetworkTransportMask()) {
        if (destroyed) return
        if (networkDebouncer.onSignal(mask, SystemClock.elapsedRealtime())) {
            mainHandler.removeCallbacks(emitNetworkChangedRunnable)
            mainHandler.postDelayed(emitNetworkChangedRunnable, NETWORK_DEBOUNCE_MS)
        }
    }

    private fun emitDebouncedNetworkChange() {
        if (destroyed) return
        val now = SystemClock.elapsedRealtime()
        if (!networkDebouncer.shouldEmit(now)) {
            if (networkDebouncer.isDirty()) {
                mainHandler.removeCallbacks(emitNetworkChangedRunnable)
                mainHandler.postDelayed(emitNetworkChangedRunnable, NETWORK_DEBOUNCE_MS)
            }
            return
        }
        networkDebouncer.consume()
        val port = activeBridgePort
        if (port == null) {
            networkChangePending = true
            return
        }
        pushNetworkChanged(port)
    }

    private fun pushNetworkChanged(port: WebExtension.Port) {
        val msg = JSONObject()
            .put("type", "networkChanged")
            .put("networkType", NetworkChangePolicy.typeName(currentNetworkTransportMask()))
        runCatching { port.postMessage(msg) }
    }

    override fun onResume() {
        mainHandler.removeCallbacks(suspendSessionRunnable)
        if (destroyed) return
        session.setActive(true)
        popupSession?.setActive(true)
    }

    override fun onPause() {
        if (destroyed) return
        // Short app switches keep the session live; only suspend after 3 minutes in background.
        mainHandler.removeCallbacks(suspendSessionRunnable)
        mainHandler.postDelayed(suspendSessionRunnable, SUSPEND_DELAY_MS)
    }

    override fun destroy() {
        destroyed = true
        filePromptGeneration++
        fileStagingExecutor.shutdownNow()
        mainHandler.removeCallbacks(suspendSessionRunnable)
        stopNetworkMonitor()
        pendingFileResult?.complete(pendingFilePrompt?.dismiss())
        pendingFilePrompt = null
        pendingFileResult = null
        clearPendingBack()
        dismissPopup()
        activeBridgePort?.let { runCatching { it.disconnect() } }
        activeBridgePort = null
        attachedExtension?.let { ext ->
            runCatching { session.webExtensionController.setMessageDelegate(ext, null, BRIDGE_NAME) }
        }
        attachedExtension = null
        runCatching { geckoView.releaseSession() }
        runCatching {
            session.stop()
            session.close()
        }
    }

    private fun isAllowedBlob(url: String): Boolean =
        EngineSchemes.isAllowedBlobUrl(url, host.expectedOrigin, HostUrlPolicy::sameOrigin)

    companion object {
        private const val BRIDGE_NAME = "dshCarryNative"
        private const val TAG = "DshCarryGecko"
        internal const val NETWORK_DEBOUNCE_MS = 500L
        internal const val SUSPEND_DELAY_MS = 180_000L
    }
}

/** Standard GeckoView mobile UA with the DshCarry app version appended for host-side detection. */
internal object GeckoUserAgent {
    private const val GECKO_VERSION = "150.0"

    fun build(androidVersion: String, appVersion: String): String {
        val release = androidVersion.trim().ifEmpty { "15" }
        val version = appVersion.trim().ifEmpty { "0.0.0" }
        return "Mozilla/5.0 (Android $release; Mobile; rv:$GECKO_VERSION) Gecko/$GECKO_VERSION Firefox/$GECKO_VERSION DshCarry/$version"
    }
}

/** Parses and sanitizes the JSON string carried by `{type:'reportBootState', payload}`. */
internal object BootStatePayload {
    private const val MAX_LABEL_LENGTH = 80

    fun parse(raw: String?): SessionBootState? {
        val text = raw?.trim().orEmpty()
        if (text.isEmpty()) return null
        return runCatching { parseJson(text) }.getOrNull()
    }

    private fun parseJson(text: String): SessionBootState? {
        val json = JSONObject(text)
        val stageRaw = if (json.isNull("stage")) null else json.optString("stage")
        val stage = BootStage.fromWire(stageRaw) ?: return null
        val progress = if (!json.has("progress") || json.isNull("progress")) {
            null
        } else {
            json.optDouble("progress", Double.NaN).takeIf { !it.isNaN() }?.toFloat()
        }
        val label = if (!json.has("label") || json.isNull("label")) null else json.optString("label")
        val done = if (json.has("done") && !json.isNull("done")) json.optInt("done", -1).takeIf { it >= 0 } else null
        val total = if (json.has("total") && !json.isNull("total")) json.optInt("total", -1).takeIf { it > 0 } else null
        return normalize(stage, progress, label, done, total)
    }

    fun normalize(
        stage: BootStage,
        progress: Float?,
        label: String?,
        done: Int? = null,
        total: Int? = null,
    ): SessionBootState {
        val clamped = progress?.takeIf { !it.isNaN() }?.coerceIn(0f, 1f)
        val cleanLabel = label
            ?.map { if (it == '\n' || it == '\r' || it == '\t') ' ' else it }
            ?.filterNot { it.isISOControl() }
            ?.joinToString("")
            ?.trim()
            ?.takeIf { it.isNotEmpty() }
            ?.take(MAX_LABEL_LENGTH)
        val safeTotal = total?.takeIf { it > 0 }
        val safeDone = done?.takeIf { it >= 0 }?.let { value -> if (safeTotal != null) value.coerceAtMost(safeTotal) else value }
        return SessionBootState(stage = stage, progress = clamped, label = cleanLabel, done = safeDone, total = safeTotal)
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
    fun typeName(mask: Int): String = when {
        mask and WIFI != 0 -> "wifi"
        mask and ETHERNET != 0 -> "ethernet"
        mask and CELLULAR != 0 -> "cellular"
        mask and VPN != 0 -> "vpn"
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
    fun onSignal(mask: Int, nowMs: Long): Boolean {
        val previous = lastMask
        lastMask = mask
        if (previous == null || previous == mask) return false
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
