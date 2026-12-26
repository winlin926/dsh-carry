package com.winlin926.dshcarry.engine

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.View
import android.view.ViewGroup
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import com.winlin926.dshcarry.BuildConfig
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.data.AppCacheState
import com.winlin926.dshcarry.net.HostUrlPolicy
import com.winlin926.dshcarry.ui.PageStateSnapshot
import com.winlin926.dshcarry.ui.PageStateRestoreResult
import com.winlin926.dshcarry.ui.PendingPageStateRestore
import com.winlin926.dshcarry.ui.SessionLaunchPolicy
import com.winlin926.dshcarry.ui.SessionPagePolicy
import com.winlin926.dshcarry.util.DeviceNameResolver
import org.json.JSONObject
import org.mozilla.geckoview.AllowOrDeny
import org.mozilla.geckoview.BasicSelectionActionDelegate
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
    private val geckoView = BrowserEngineFactory.createSessionView(activity)
    private val blobDownloads = BlobDownloads(activity)
    private var pageColor = backgroundColor
    private val session: GeckoSession
    private var canNavigateBack = false
    private var currentUrl: String? = null
    private var initialNavigation: InitialNavigation? = null
    private var destroyed = false
    private var attachedExtension: WebExtension? = null
    private var activeBridgePort: WebExtension.Port? = null
    private var backRequestSeq = 0
    private var pendingBackId: String? = null
    private var bridgeDocument = 0L
    private var pendingBackCallback: ((WebBackResult) -> Unit)? = null
    private var pendingBackTimeout: Runnable? = null
    private var pendingNavCacheClearEpoch: Long = 0L
    private var pendingNavCacheClearOrigin: String? = null
    private var cacheClearSeq = 0
    private var pendingCacheClearId: String? = null
    private var pendingCacheClearCallback: ((Boolean) -> Unit)? = null
    private var pendingCacheClearTimeout: Runnable? = null
    private var pageStateSeq = 0
    private var pendingPageStateId: String? = null
    private var pendingPageStateCallback: ((PageStateSnapshot?) -> Unit)? = null
    private var pendingPageStateTimeout: Runnable? = null
    private var pendingRestoreId: String? = null
    private var pendingRestoreTimeout: Runnable? = null
    private var networkChangeEpoch = 0
    private var lastNetworkState: NetworkState = NetworkState.UNKNOWN
    private var lastLanReachableOverVpn: Boolean? = null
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

    private var networkChangePending = false
    private val networkMonitor = SessionNetworkMonitor(
        activity.applicationContext,
        mainHandler,
        pauseLan = {
            activeBridgePort?.let { port ->
                runCatching { port.postMessage(JSONObject().put("type", "lanUnavailable")) }.isSuccess
            } ?: false
        },
        onChanged = { state ->
            handleNetworkStateChanged(state)
        },
    )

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
            val senderUrl = port.sender.url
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
                "publicEntry" -> if (activeBridgePort === port) host.confirmPublicEntry()
                "accessRevoked" -> if (activeBridgePort === port) host.onAccessRevoked()
                "openHostList" -> {
                    host.returnToHostList(clearTask = true)
                }
                "openAppSettings" -> {
                    host.openAppSettings(routes = payload.optBoolean("routes", false))
                }
                "openAppUpdate" -> {
                    host.openAppUpdate()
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
                    if (port !== activeBridgePort || id.isEmpty() || id != pendingBackId) return
                    val generation = payload.optInt("chatHome", 0)
                    val result = when {
                        payload.opt("consumed") == true -> WebBackResult.Handled
                        payload.opt("consumed") == false && payload.opt("history") == true -> WebBackResult.History
                        payload.opt("consumed") == false && generation > 0 ->
                            WebBackResult.Home(bridgeDocument, generation)
                        else -> WebBackResult.Unknown
                    }
                    resolvePendingBack(result)
                }
                "clearAssetCachesResult" -> {
                    val id = payload.optString("id", "")
                    if (port !== activeBridgePort || id.isEmpty() || id != pendingCacheClearId) return
                    resolvePendingCacheClear(payload.optBoolean("ok", false))
                }
                "pageStateResult" -> {
                    val id = payload.optString("id", "")
                    if (port !== activeBridgePort || id.isEmpty() || id != pendingPageStateId) return
                    resolvePendingPageState(parsePageStateSnapshot(payload))
                }
                "restorePageStateResult" -> {
                    val id = payload.optString("id", "")
                    if (port !== activeBridgePort || id.isEmpty() || id != pendingRestoreId) return
                    clearPendingRestore()
                    host.onPageStateRestoreResult(
                        PageStateRestoreResult(
                            id = id,
                            ok = payload.optBoolean("ok", false),
                            draftRestored = payload.optBoolean("draftRestored", false),
                            scrollRestored = payload.optBoolean("scrollRestored", false),
                            workspace = payload.optBoolean("workspace", true),
                        ),
                    )
                }
            }
        }

        override fun onDisconnect(port: WebExtension.Port) {
            if (activeBridgePort === port) {
                activeBridgePort = null
                resolvePendingBack(WebBackResult.Unknown)
                resolvePendingCacheClear(false)
                resolvePendingPageState(null)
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
            if (!HostUrlPolicy.sameOrigin(senderUrl, host.expectedOrigin)) {
                port.disconnect()
                return
            }
            resolvePendingBack(WebBackResult.Unknown)
            bridgeDocument++
            activeBridgePort = port
            networkMonitor.resetPause()
            port.setDelegate(bridgePortDelegate)
            val currentState = networkMonitor.currentState()
            lastNetworkState = currentState
            val initMsg = JSONObject()
                .put("type", "init")
                .put("expectedOrigin", host.expectedOrigin)
                .put("bridgeVersion", 1)
                .put("canReturnToPublic", host.canReturnToPublic)
                .put("lanEntry", host.canReturnToPublic ||
                    HostUrlPolicy.isPrivateOrLoopbackHost(Uri.parse(host.expectedOrigin).host.orEmpty()))
                .put("platform", "android")
                .put("appVersion", host.appVersion)
                .put("deviceName", deviceName)
                .put("bgNotifyState", host.getBackgroundNotifyStateJson())
                .put("routePreference", host.routePreference)
                .put("networkType", currentState.legacyType())
                .put("networkState", currentState.toJson())
            runCatching { port.postMessage(initMsg) }
            host.pendingPageStateRestore()?.let { restore ->
                pushRestorePageState(port, restore)
            }
            if (networkChangePending) {
                networkChangePending = false
                pushNetworkChanged(port, lastNetworkState, lastLanReachableOverVpn)
            }
        }
    }

    init {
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
        networkMonitor.start()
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
            override fun onCrash(session: GeckoSession) = host.onEngineStopped()
            override fun onKill(session: GeckoSession) = host.onEngineStopped()

            override fun onTitleChange(session: GeckoSession, title: String?) {
                host.onPageTitle(title)
            }

            override fun onExternalResponse(session: GeckoSession, response: WebResponse) {
                handleExternalResponse(response)
            }
        }

        target.progressDelegate = object : GeckoSession.ProgressDelegate {
            override fun onPageStart(session: GeckoSession, url: String) {
                if (url == "about:blank") return
                resolvePendingBack(WebBackResult.Unknown)
                LaunchTiming.mark("page_started")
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
                val clearEpoch = pendingNavCacheClearEpoch
                val clearOrigin = pendingNavCacheClearOrigin
                if (clearEpoch > 0L && clearOrigin != null && HostUrlPolicy.sameOrigin(url, clearOrigin)) {
                    // Reaching a page (including a proxy error) does not prove that CacheStorage was cleared.
                    clearAssetCaches { cleared ->
                        if (cleared) AppCacheState.markSwCacheCleared(activity, clearOrigin, clearEpoch)
                    }
                    pendingNavCacheClearEpoch = 0L
                    pendingNavCacheClearOrigin = null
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
                val picker = if (intent.type == "image/*") {
                    val request = PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
                    when {
                        prompt.capture != GeckoSession.PromptDelegate.FilePrompt.Capture.NONE ->
                            Intent(android.provider.MediaStore.ACTION_IMAGE_CAPTURE)
                        prompt.type == GeckoSession.PromptDelegate.FilePrompt.Type.MULTIPLE ->
                            ActivityResultContracts.PickMultipleVisualMedia().createIntent(activity, request)
                        else -> ActivityResultContracts.PickVisualMedia().createIntent(activity, request)
                    }
                } else intent
                val launched = host.launchFileChooser(picker) ||
                    (picker !== intent && picker.action != android.provider.MediaStore.ACTION_IMAGE_CAPTURE &&
                        host.launchFileChooser(intent))
                if (!launched) {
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

    private fun handleExternalResponse(response: WebResponse) {
        fun header(name: String) = response.headers.entries.firstOrNull { it.key.equals(name, ignoreCase = true) }?.value
        val type = header("content-type")?.substringBefore(';')?.trim()?.takeIf { it.isNotEmpty() }
        val disposition = header("content-disposition")
        if (isAllowedBlob(response.uri)) {
            val name = Uri.parse(response.uri).fragment?.takeIf { it.startsWith("filename=") }?.removePrefix("filename=")
            blobDownloads.accept(response.body, disposition, type, name)
            return
        }
        runCatching { response.body?.close() }
        host.handleDownload(response.uri, null, disposition, type)
    }

    private fun createPopupSession(): GeckoSession {
        dismissPopup()
        val parent = geckoView.parent as ViewGroup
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
                mainHandler.post { if (popupSession === popup) dismissPopup() }
                return GeckoResult.fromValue(AllowOrDeny.DENY)
            }

            override fun onLoadError(
                session: GeckoSession,
                uri: String?,
                error: WebRequestError,
            ): GeckoResult<String>? {
                if (error.category == WebRequestError.ERROR_CATEGORY_SECURITY) {
                    mainHandler.post { if (popupSession === popup) dismissPopup() }
                }
                return null
            }
        }
        popup.contentDelegate = object : GeckoSession.ContentDelegate {
            override fun onExternalResponse(session: GeckoSession, response: WebResponse) {
                if (session === popupSession && isAllowedBlob(response.uri)) handleExternalResponse(response)
                else runCatching { response.body?.close() }
            }

            override fun onCloseRequest(session: GeckoSession) {
                mainHandler.post { if (popupSession === popup) dismissPopup() }
            }
        }
        // onNewSession requires an unopened session. Gecko opens it with the parent's runtime.
        val pv = BrowserEngineFactory.createSessionView(activity).apply {
            setBackgroundColor(pageColor)
            coverUntilFirstPaint(pageColor)
            setSession(popup)
        }
        popupSession = popup
        popupView = pv
        // Two overlapping SurfaceViews have no guaranteed Z order. Keep the page attached
        // but let its surface pause until the popup is gone.
        geckoView.visibility = View.INVISIBLE
        parent.addView(pv, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        pv.requestFocus()
        return popup
    }

    override fun setBackgroundColor(color: Int) {
        pageColor = color
        geckoView.setBackgroundColor(color)
        popupView?.setBackgroundColor(color)
    }

    override fun loadInitial() {
        if (destroyed || initialNavigation != null) return
        LaunchTiming.mark("load_initial")
        // Install the extension first (or in parallel with LAN probing). Never load a page that
        // would have to be reloaded to inject the bridge at document_start.
        val navigation = InitialNavigation { lan ->
            if (lan == null) startUpstreamLoad() else startLanLoad(lan)
        }
        initialNavigation = navigation
        GeckoRuntimeHolder.ensureBridgeExtension(activity) { extension ->
            if (destroyed || navigation !== initialNavigation) return@ensureBridgeExtension
            if (extension == null) {
                host.onEngineStopped()
                return@ensureBridgeExtension
            }
            attachedExtension = extension
            session.webExtensionController.setMessageDelegate(extension, bridgeMessageDelegate, BRIDGE_NAME)
            navigation.bridgeReady()
            if (host.hasAlternateEntryProbe) {
                // Parallel candidate resolution runs after extension installation so authorization
                // (cookie fetch / HTTPS-only mirror + /rc/ping) can verify each arriving candidate immediately.
                Thread({
                    val started = SystemClock.elapsedRealtime()
                    val authorizedOrigin = host.awaitAuthorizedAlternateEntry(1200L)
                    val elapsed = SystemClock.elapsedRealtime() - started
                    mainHandler.post {
                        if (destroyed || navigation !== initialNavigation) return@post
                        if (authorizedOrigin != null) {
                            host.useLanEntry(authorizedOrigin)
                            LaunchTiming.mark(
                                "load_uri",
                                mapOf("target" to "lan", "authorizationMs" to elapsed),
                            )
                            loadSessionUri(host.initialUrl)
                        } else {
                            // A reachable but unauthorized public entry beats falling back to a dead LAN
                            // canonical page: keep the reachable page and let the host explain why to pair.
                            val unauthorized = host.consumeUnauthorizedAlternateEntry()
                            if (unauthorized != null) {
                                host.useLanEntry(unauthorized)
                                host.onAlternateEntryUnauthorized(unauthorized)
                                LaunchTiming.mark(
                                    "load_uri",
                                    mapOf("target" to "public", "reason" to "authorization_failed"),
                                )
                                loadSessionUri(host.initialUrl)
                            } else {
                                startUpstreamLoad()
                            }
                        }
                    }
                }, "dsh-lan-decision").apply { isDaemon = true }.start()
            } else {
                navigation.routeReady(null)
            }
        }
    }

    private fun loadSessionUri(url: String) {
        val origin = HostUrlPolicy.normalizeHostOrigin(url)
        if (origin != null && AppCacheState.needsSwCacheClear(activity, origin)) {
            val target = SessionPagePolicy.appendClearCacheQuery(url, host.expectedOrigin)
            pendingNavCacheClearEpoch = AppCacheState.currentEpoch(activity)
            pendingNavCacheClearOrigin = origin
            session.load(
                GeckoSession.Loader()
                    .uri(target)
                    .flags(GeckoSession.LOAD_FLAGS_BYPASS_CACHE),
            )
            return
        }
        pendingNavCacheClearEpoch = 0L
        pendingNavCacheClearOrigin = null
        session.loadUri(url)
    }

    private fun startUpstreamLoad() {
        LaunchTiming.mark("load_uri", mapOf("target" to "upstream"))
        loadSessionUri(host.initialUrl)
    }

    private fun startLanLoad(lanOrigin: String) {
        val navigation = initialNavigation
        LaunchTiming.mark("route_authorization_start")
        Thread({
            val started = SystemClock.elapsedRealtime()
            // Extension installation can finish well before its background port starts.
            // Wait off the UI thread, returning immediately when the bridge answers.
            val authorized = host.authorizeEntry(lanOrigin)
            val elapsed = SystemClock.elapsedRealtime() - started
            mainHandler.post {
                if (destroyed || initialNavigation !== navigation) return@post
                if (authorized) {
                    host.useLanEntry(lanOrigin)
                    LaunchTiming.mark(
                        "load_uri",
                        mapOf("target" to "lan", "authorizationMs" to elapsed),
                    )
                    loadSessionUri(host.initialUrl)
                } else {
                    LaunchTiming.mark("lan_entry_aborted", mapOf("reason" to "authorization_failed", "elapsedMs" to elapsed))
                    startUpstreamLoad()
                }
            }
        }, "dsh-route-authorization").apply { isDaemon = true }.start()
    }

    override fun reloadOrLoadInitial() {
        val current = currentUrl
        if (current != null) {
            val origin = HostUrlPolicy.normalizeHostOrigin(current)
            if (origin != null && AppCacheState.needsSwCacheClear(activity, origin)) {
                loadSessionUri(current)
            } else {
                session.reload()
            }
        } else {
            initialNavigation = null
            loadInitial()
        }
    }

    override fun loadUrl(url: String) {
        if (destroyed) return
        initialNavigation = null // Ignore a stale probe or cookie copy after an explicit retry.
        LaunchTiming.mark("load_url")
        loadSessionUri(url)
    }

    override fun canGoBack(): Boolean = canNavigateBack

    override fun goBack() {
        session.goBack()
    }

    override fun dispatchBackToWeb(timeoutMs: Long, onResult: (WebBackResult) -> Unit) {
        val port = activeBridgePort
        if (destroyed || port == null) {
            onResult(WebBackResult.Unknown)
            return
        }
        // Supersede any in-flight request without firing fallback navigation for the older press.
        clearPendingBack()
        val id = "back-${++backRequestSeq}"
        pendingBackId = id
        pendingBackCallback = onResult
        val timeout = Runnable {
            // A late action can still close a web layer. Never guess the page was home.
            if (pendingBackId == id) resolvePendingBack(WebBackResult.Unknown)
        }
        pendingBackTimeout = timeout
        mainHandler.postDelayed(timeout, timeoutMs.coerceIn(40L, 500L))
        val sent = runCatching {
            port.postMessage(JSONObject().put("type", "backPress").put("id", id))
            true
        }.getOrDefault(false)
        if (!sent && pendingBackId == id) {
            resolvePendingBack(WebBackResult.Unknown)
        }
    }

    private fun clearPendingBack() {
        pendingBackTimeout?.let { mainHandler.removeCallbacks(it) }
        pendingBackTimeout = null
        pendingBackId = null
        pendingBackCallback = null
    }

    private fun resolvePendingBack(result: WebBackResult) {
        val cb = pendingBackCallback ?: return
        clearPendingBack()
        cb(result)
    }

    override fun onKeyboardHidden() {
        if (destroyed || hasPopup()) return
        val port = activeBridgePort ?: return
        // One-way notification. Older extensions can ignore it. Never synthesize Back here.
        runCatching { port.postMessage(JSONObject().put("type", "imeHidden")) }
    }

    override fun clearTextSelection(): Boolean {
        // Finishing the floating toolbar alone can leave the Gecko selection highlighted.
        val delegate = (popupSession ?: session).selectionActionDelegate as? BasicSelectionActionDelegate
            ?: return false
        if (delegate.selection == null) return false
        delegate.clearSelection()
        return true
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
            if (!destroyed) {
                geckoView.visibility = View.VISIBLE
                geckoView.requestFocus()
            }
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
        if (clip != null && clip.itemCount > 0) {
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
                if (staged.size < uris.size) {
                    Toast.makeText(activity, activity.getString(R.string.pick_read_failed, uris.size - staged.size), Toast.LENGTH_LONG).show()
                }
                val response = if (staged.isEmpty()) {
                    prompt.dismiss()
                } else {
                    prompt.confirm(activity.applicationContext, staged.toTypedArray())
                }
                result.complete(response)
            }
        }
    }

    override fun clearAssetCaches(onComplete: (Boolean) -> Unit) {
        val port = activeBridgePort
        if (destroyed || port == null) {
            onComplete(false)
            return
        }
        resolvePendingCacheClear(false)
        val id = "cache-clear-${++cacheClearSeq}"
        pendingCacheClearId = id
        pendingCacheClearCallback = onComplete
        val timeout = Runnable {
            if (pendingCacheClearId == id) resolvePendingCacheClear(false)
        }
        pendingCacheClearTimeout = timeout
        mainHandler.postDelayed(timeout, 2_500L)
        val sent = runCatching {
            port.postMessage(JSONObject().put("type", "clearAssetCaches").put("id", id))
            true
        }.getOrDefault(false)
        if (!sent && pendingCacheClearId == id) {
            resolvePendingCacheClear(false)
        }
    }

    private fun clearPendingCacheClear() {
        pendingCacheClearTimeout?.let { mainHandler.removeCallbacks(it) }
        pendingCacheClearTimeout = null
        pendingCacheClearId = null
        pendingCacheClearCallback = null
    }

    private fun resolvePendingCacheClear(ok: Boolean) {
        val cb = pendingCacheClearCallback ?: return
        clearPendingCacheClear()
        cb(ok)
    }

    override fun inspectPageState(timeoutMs: Long, onResult: (PageStateSnapshot?) -> Unit) {
        val port = activeBridgePort
        if (destroyed || port == null) {
            onResult(null)
            return
        }
        resolvePendingPageState(null)
        val id = "page-state-${++pageStateSeq}"
        pendingPageStateId = id
        pendingPageStateCallback = onResult
        val timeout = Runnable {
            if (pendingPageStateId == id) resolvePendingPageState(null)
        }
        pendingPageStateTimeout = timeout
        mainHandler.postDelayed(timeout, timeoutMs.coerceIn(200L, 3_000L))
        val sent = runCatching {
            port.postMessage(JSONObject().put("type", "inspectPageState").put("id", id))
            true
        }.getOrDefault(false)
        if (!sent && pendingPageStateId == id) {
            resolvePendingPageState(null)
        }
    }

    private fun clearPendingPageState() {
        pendingPageStateTimeout?.let { mainHandler.removeCallbacks(it) }
        pendingPageStateTimeout = null
        pendingPageStateId = null
        pendingPageStateCallback = null
    }

    private fun resolvePendingPageState(snapshot: PageStateSnapshot?) {
        val cb = pendingPageStateCallback ?: return
        clearPendingPageState()
        cb(snapshot)
    }

    private fun parsePageStateSnapshot(payload: JSONObject): PageStateSnapshot = PageStateSnapshot(
        recognized = payload.optBoolean("recognized", false),
        path = payload.optString("path", "/").ifBlank { "/" },
        sessionId = if (payload.isNull("sessionId")) null else payload.optString("sessionId", "").takeIf { it.isNotBlank() },
        draftText = payload.optString("draftText", ""),
        draftRestorable = payload.optBoolean("draftRestorable", false),
        attachmentCount = payload.optInt("attachmentCount", 0).coerceAtLeast(0),
        attachmentsRestorable = payload.optBoolean("attachmentsRestorable", false),
        uploading = payload.optBoolean("uploading", false),
        scrollTop = payload.optInt("scrollTop", 0).coerceAtLeast(0),
        scrollHeight = payload.optInt("scrollHeight", 0).coerceAtLeast(0),
        atBottom = payload.optBoolean("atBottom", true),
    )

    private fun pushRestorePageState(port: WebExtension.Port, restore: PendingPageStateRestore) {
        clearPendingRestore()
        val snapshot = restore.snapshot
        val stateJson = JSONObject()
            .put("draftText", snapshot.draftText)
            .put("scrollTop", snapshot.scrollTop)
            .put("atBottom", snapshot.atBottom)
        if (!snapshot.sessionId.isNullOrBlank()) stateJson.put("sessionId", snapshot.sessionId)
        val msg = JSONObject()
            .put("type", "restorePageState")
            .put("id", restore.id)
            .put("state", stateJson)
        val sent = runCatching { port.postMessage(msg) }.isSuccess
        if (!sent) {
            host.onPageStateRestoreResult(PageStateRestoreResult(id = restore.id, ok = false, workspace = false))
            return
        }
        pendingRestoreId = restore.id
        val timeout = Runnable {
            if (pendingRestoreId != restore.id) return@Runnable
            clearPendingRestore()
            host.onPageStateRestoreResult(PageStateRestoreResult(id = restore.id, ok = false, timedOut = true))
        }
        pendingRestoreTimeout = timeout
        mainHandler.postDelayed(timeout, RESTORE_RESULT_TIMEOUT_MS)
    }

    private fun clearPendingRestore() {
        pendingRestoreTimeout?.let { mainHandler.removeCallbacks(it) }
        pendingRestoreTimeout = null
        pendingRestoreId = null
    }

    override fun cancelPageStateRestore() {
        val id = pendingRestoreId ?: return
        clearPendingRestore()
        val port = activeBridgePort ?: return
        runCatching { port.postMessage(JSONObject().put("type", "cancelPageStateRestore").put("id", id)) }
    }

    private fun handleNetworkStateChanged(state: NetworkState) {
        val epoch = ++networkChangeEpoch
        lastNetworkState = state
        if (state.needsVpnLanProbe()) {
            Thread({
                val reachable = host.probeActiveLanOverVpn(SessionLaunchPolicy.VPN_LAN_PROBE_TIMEOUT_MS)
                mainHandler.post {
                    if (destroyed || epoch != networkChangeEpoch) return@post
                    lastLanReachableOverVpn = reachable
                    deliverNetworkChange(state, reachable)
                }
            }, "dsh-vpn-lan-probe").apply { isDaemon = true }.start()
        } else {
            lastLanReachableOverVpn = null
            deliverNetworkChange(state, null)
        }
    }

    private fun deliverNetworkChange(state: NetworkState, lanReachableOverVpn: Boolean?) {
        val port = activeBridgePort
        if (port == null) {
            networkChangePending = true
        } else {
            pushNetworkChanged(port, state, lanReachableOverVpn)
        }
        host.onNetworkStateChanged(state, lanReachableOverVpn)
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
            .put("routePreference", host.routePreference)
            .put("canReturnToPublic", host.canReturnToPublic)
        runCatching { port.postMessage(msg) }
    }

    private fun pushNetworkChanged(
        port: WebExtension.Port,
        state: NetworkState = networkMonitor.currentState(),
        lanReachableOverVpn: Boolean? = null,
    ) {
        val msg = JSONObject()
            .put("type", "networkChanged")
            .put("networkType", state.legacyType())
            .put("networkState", state.toJson())
        if (lanReachableOverVpn != null) {
            msg.put("lanReachable", lanReachableOverVpn)
        }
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
        clearPendingBack()
        // Short app switches keep the session live; only suspend after 3 minutes in background.
        mainHandler.removeCallbacks(suspendSessionRunnable)
        mainHandler.postDelayed(suspendSessionRunnable, SUSPEND_DELAY_MS)
    }

    override fun destroy() {
        destroyed = true
        blobDownloads.close()
        filePromptGeneration++
        fileStagingExecutor.shutdownNow()
        mainHandler.removeCallbacks(suspendSessionRunnable)
        networkMonitor.stop()
        pendingFileResult?.complete(pendingFilePrompt?.dismiss())
        pendingFilePrompt = null
        pendingFileResult = null
        clearPendingBack()
        clearPendingCacheClear()
        clearPendingPageState()
        clearPendingRestore()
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
        internal const val SUSPEND_DELAY_MS = 180_000L
        // The content script gives up after 6s; allow its result to arrive before failing closed.
        private const val RESTORE_RESULT_TIMEOUT_MS = 7_000L
    }
}

/** Both callbacks arrive on the UI thread. A null route means the original host won. */
internal class InitialNavigation(private val navigate: (String?) -> Unit) {
    private var bridgeInstalled = false
    private var routeResolved = false
    private var origin: String? = null

    fun bridgeReady() {
        if (bridgeInstalled) return
        bridgeInstalled = true
        if (routeResolved) navigate(origin)
    }

    fun routeReady(lan: String?) {
        if (routeResolved) return
        routeResolved = true
        origin = lan
        if (bridgeInstalled) navigate(lan)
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
