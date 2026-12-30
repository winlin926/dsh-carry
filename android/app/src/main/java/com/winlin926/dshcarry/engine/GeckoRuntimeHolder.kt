package com.winlin926.dshcarry.engine

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.winlin926.dshcarry.BuildConfig
import com.winlin926.dshcarry.data.AppThemeMode
import com.winlin926.dshcarry.data.AppThemeState
import com.winlin926.dshcarry.net.HostUrlPolicy
import com.winlin926.dshcarry.util.MainProcessGuard
import kotlinx.coroutines.CompletableDeferred
import org.json.JSONObject
import org.mozilla.geckoview.GeckoRuntime
import org.mozilla.geckoview.GeckoRuntimeSettings
import org.mozilla.geckoview.StorageController
import org.mozilla.geckoview.WebExtension
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Process-wide GeckoRuntime owner plus the built-in WebExtension cookie port.
 * Cookie headers live strictly in RAM and are never persisted to disk or logged.
 */
internal object GeckoRuntimeHolder {
    private const val TAG = "DshCarryGecko"
    private const val EXTENSION_URI = "resource://android/assets/extensions/dsh-carry-bridge/"
    private const val EXTENSION_ID = "dsh-carry-bridge@winlin926.local"
    private const val COOKIE_NATIVE_APP = "dshCarryCookies"
    private const val COOKIE_FETCH_TIMEOUT_MS = 3_500L

    private val mainHandler = Handler(Looper.getMainLooper())
    private val lock = Any()

    @Volatile
    private var appContext: Context? = null

    @Volatile
    private var runtime: GeckoRuntime? = null

    @Volatile
    private var bridgeExtension: WebExtension? = null

    @Volatile
    private var extensionInstalling = false
    private var installAttempt = 0

    @Volatile
    private var cookiePort: WebExtension.Port? = null

    private val extensionWaiters = mutableListOf<(WebExtension?) -> Unit>()
    private val cookieCache = ConcurrentHashMap<String, String>()
    private val pendingCookieWaiters = ConcurrentHashMap<String, CountDownLatch>()
    private val pendingCookieResults = ConcurrentHashMap<String, String>()
    private val cookieCommandLock = Any()
    private val pendingCookieCommands = ArrayDeque<JSONObject>()
    private val pendingSetOriginWaiters = ConcurrentHashMap<String, CountDownLatch>()
    private val pendingSetOriginResults = ConcurrentHashMap<String, Boolean>()
    private val trackedOrigins = ConcurrentHashMap.newKeySet<String>()

    // A built-in extension update can deliver two ports in the same main-loop turn.
    // Keep commands queued until the replacement port has settled.
    private var connectingPort: WebExtension.Port? = null
    private var waitingForPort: CompletableDeferred<WebExtension.Port>? = null
    private val activateBridge = Runnable {
        val port = connectingPort ?: return@Runnable
        connectingPort = null
        val queued = synchronized(cookieCommandLock) {
            cookiePort = port
            pendingCookieCommands.toList().also { pendingCookieCommands.clear() }
        }
        LaunchTiming.mark("bridge_port_ready")
        for (message in queued) {
            val id = message.optString("id")
            if (id.isNotEmpty() && id !in pendingCookieWaiters.keys && id !in pendingSetOriginWaiters.keys) continue
            runCatching { port.postMessage(message) }.onFailure {
                pendingCookieWaiters.remove(id)?.countDown()
                pendingSetOriginWaiters.remove(id)?.countDown()
            }
        }
        for (origin in trackedOrigins) sendCookieCommand("trackOrigin", origin)
        waitingForPort?.complete(port)
        waitingForPort = null
    }

    private val cookiePortDelegate = object : WebExtension.PortDelegate {
        override fun onPortMessage(message: Any, port: WebExtension.Port) {
            if (port !== cookiePort) return
            val json = message as? JSONObject ?: return
            val type = json.optString("type")
            if (type == "storageResult") {
                StorageBridge.complete(json)
                return
            }
            if (type == "setOriginCookieResult") {
                val id = json.optString("id", "")
                pendingSetOriginWaiters[id]?.let { waiter ->
                    pendingSetOriginResults[id] = json.optBoolean("ok", false)
                    if (pendingSetOriginWaiters.remove(id, waiter)) waiter.countDown()
                    else pendingSetOriginResults.remove(id)
                }
                return
            }
            if (type != "cookies") return
            val rawOrigin = json.optString("origin", "")
            val origin = HostUrlPolicy.normalizeHostOrigin(rawOrigin) ?: return
            if (origin !in trackedOrigins) return
            val cookie = json.optString("cookie", "")
            if (cookie.isNotEmpty()) {
                cookieCache[origin] = cookie
            } else {
                cookieCache.remove(origin)
            }
            val requestId = json.optString("id", "").takeIf { it.isNotEmpty() && it != "null" }
            if (requestId != null) pendingCookieWaiters[requestId]?.let { waiter ->
                pendingCookieResults[requestId] = cookie
                if (pendingCookieWaiters.remove(requestId, waiter)) waiter.countDown()
                else pendingCookieResults.remove(requestId)
            }
        }

        override fun onDisconnect(port: WebExtension.Port) {
            if (connectingPort === port) {
                mainHandler.removeCallbacks(activateBridge)
                connectingPort = null
            }
            if (cookiePort === port) dropActivePort()
        }
    }

    private val cookieMessageDelegate = object : WebExtension.MessageDelegate {
        override fun onConnect(port: WebExtension.Port) {
            if (port.sender.environmentType != WebExtension.MessageSender.ENV_TYPE_EXTENSION) {
                port.disconnect()
                return
            }
            val replacing = cookiePort != null || connectingPort != null
            if (cookiePort != null) dropActivePort()
            port.setDelegate(cookiePortDelegate)
            connectingPort = port
            mainHandler.removeCallbacks(activateBridge)
            if (replacing) {
                mainHandler.postDelayed(activateBridge, 32L)
            } else {
                mainHandler.post(activateBridge)
            }
        }
    }

    private fun dropActivePort() {
        synchronized(cookieCommandLock) { cookiePort = null }
        StorageBridge.disconnected()
    }

    fun isBridgeReady() = cookiePort != null

    // Main thread only. Storage waits for the existing extension and takes no part in startup.
    suspend fun awaitBridgePort(): WebExtension.Port {
        cookiePort?.let { return it }
        val pending = waitingForPort ?: CompletableDeferred<WebExtension.Port>().also { waitingForPort = it }
        return pending.await()
    }

    fun initContext(context: Context) {
        if (appContext == null) {
            appContext = context.applicationContext
        }
    }

    /** Must be called on the main thread. */
    fun getOrCreate(context: Context): GeckoRuntime {
        val ctx = context.applicationContext ?: context
        // Second line of defence: never create a GeckoRuntime in GeckoView's child processes,
        // regardless of which caller reaches this entry point in the future.
        MainProcessGuard.requireMainProcess(ctx)
        initContext(ctx)
        runtime?.let { return it }
        synchronized(lock) {
            runtime?.let { return it }
            LaunchTiming.mark("runtime_create_start")
            val settings = GeckoRuntimeSettings.Builder()
                .remoteDebuggingEnabled(BuildConfig.DEBUG)
                .consoleOutput(BuildConfig.DEBUG)
                .automaticFontSizeAdjustment(true)
                .preferredColorScheme(toGeckoColorScheme(AppThemeState.mode))
                .build()
            val created = GeckoRuntime.create(ctx, settings)
            // GeckoView's settings copy constructor leaves mPreferredColorScheme at SYSTEM;
            // apply the persisted preference directly on the created runtime settings so cold starts match.
            created.settings.setPreferredColorScheme(toGeckoColorScheme(AppThemeState.mode))
            runtime = created
            LaunchTiming.mark("runtime_create_ready")
            // Kick off built-in extension install eagerly so the first page load sees it promptly.
            ensureBridgeExtension(ctx) {}
            return created
        }
    }

    /** Installs/reuses the built-in WebExtension and delivers it on the main thread. */
    fun ensureBridgeExtension(context: Context, onReady: (WebExtension?) -> Unit) {
        val ctx = context.applicationContext
        initContext(ctx)
        val deliver: (WebExtension?) -> Unit = { ext ->
            if (Looper.myLooper() == Looper.getMainLooper()) {
                onReady(ext)
            } else {
                mainHandler.post { onReady(ext) }
            }
        }
        bridgeExtension?.let {
            deliver(it)
            return
        }
        val runOnMain = Runnable {
            bridgeExtension?.let {
                onReady(it)
                return@Runnable
            }
            synchronized(lock) {
                extensionWaiters.add(onReady)
                if (extensionInstalling) return@Runnable
                extensionInstalling = true
            }
            val rt = getOrCreate(ctx)
            val attempt = ++installAttempt
            fun complete(ext: WebExtension?) {
                if (attempt != installAttempt || !extensionInstalling) return
                ext?.setMessageDelegate(cookieMessageDelegate, COOKIE_NATIVE_APP)
                val callbacks = synchronized(lock) {
                    bridgeExtension = ext
                    extensionInstalling = false
                    ArrayList(extensionWaiters).also { extensionWaiters.clear() }
                }
                LaunchTiming.mark("bridge_extension_ready", mapOf("ok" to (ext != null)))
                callbacks.forEach { it(ext) }
            }
            val timeout = Runnable { complete(null) }
            mainHandler.postDelayed(timeout, 10_000)
            try {
                rt.webExtensionController.ensureBuiltIn(EXTENSION_URI, EXTENSION_ID).accept(
                    { ext -> mainHandler.post { mainHandler.removeCallbacks(timeout); complete(ext) } },
                    { error ->
                        Log.w(TAG, "Failed to install built-in bridge WebExtension", error)
                        mainHandler.post { mainHandler.removeCallbacks(timeout); complete(null) }
                    },
                )
            } catch (error: RuntimeException) {
                Log.w(TAG, "Bridge unavailable", error)
                mainHandler.removeCallbacks(timeout)
                complete(null)
            }
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
            runOnMain.run()
        } else {
            mainHandler.post(runOnMain)
        }
    }

    fun trackOriginCookies(origin: String) {
        val normalized = HostUrlPolicy.normalizeHostOrigin(origin) ?: return
        val ctx = appContext ?: return
        if (!trackedOrigins.add(normalized)) return
        ensureBridgeExtension(ctx) {
            if (cookiePort != null && normalized in trackedOrigins) sendCookieCommand("trackOrigin", normalized)
        }
    }

    fun isRuntimeInitialized(): Boolean = runtime != null

    fun getCachedCookieHeader(origin: String): String? = cookieCache[origin]?.takeIf { it.isNotEmpty() }

    /**
     * Reads the current Cookie header for [origin] (including HttpOnly cookies).
     * Never blocks the main thread; when [allowRuntimeBoot] is false and GeckoRuntime has not
     * been started yet (e.g. sticky NotificationMonitorService cold restart), returns null without
     * spawning GeckoRuntime in the background.
     */
    fun getCookieHeader(urlOrOrigin: String, allowRuntimeBoot: Boolean = true, fresh: Boolean = false): String? {
        val origin = HostUrlPolicy.normalizeHostOrigin(urlOrOrigin) ?: return null
        val cached = if (fresh) null else getCachedCookieHeader(origin)
        if (Looper.myLooper() == Looper.getMainLooper()) {
            if (allowRuntimeBoot || runtime != null) trackOriginCookies(origin)
            return cached
        }
        if (cached != null) return cached
        if (!allowRuntimeBoot && runtime == null) return null
        val ctx = appContext ?: return null
        trackedOrigins.add(origin)
        val requestId = UUID.randomUUID().toString()
        val latch = CountDownLatch(1)
        val message = JSONObject().put("type", "getCookies").put("origin", origin).put("id", requestId)
        pendingCookieWaiters[requestId] = latch
        val posted = mainHandler.post {
            ensureBridgeExtension(ctx) { ext ->
                if (pendingCookieWaiters[requestId] !== latch) return@ensureBridgeExtension
                if (ext == null || !postCookieMessage(message)) {
                    pendingCookieWaiters.remove(requestId)?.countDown()
                }
            }
        }
        if (!posted) {
            pendingCookieWaiters.remove(requestId)
            return null
        }
        try {
            latch.await(COOKIE_FETCH_TIMEOUT_MS, TimeUnit.MILLISECONDS)
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
        } finally {
            pendingCookieWaiters.remove(requestId)
            synchronized(cookieCommandLock) { pendingCookieCommands.remove(message) }
        }
        val fetched = pendingCookieResults.remove(requestId)
        return if (fresh || fetched != null) fetched?.takeIf { it.isNotEmpty() } else getCachedCookieHeader(origin)
    }

    fun clearDataForOrigin(origin: String, retainedHosts: Set<String>) {
        cookieCache.remove(origin)
        trackedOrigins.remove(origin)
        val host = java.net.URI(origin).host
        val ctx = appContext ?: return
        val clearAction = Runnable {
            sendCookieCommand("forgetOrigin", origin)
            // Gecko clears all ports and schemes for a hostname. Keep shared site data.
            if (host in retainedHosts) return@Runnable
            val rt = runtime ?: getOrCreate(ctx)
            rt.storageController.clearDataFromHost(host, StorageController.ClearFlags.ALL)
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
            clearAction.run()
        } else {
            val latch = CountDownLatch(1)
            mainHandler.post {
                try {
                    clearAction.run()
                } finally {
                    latch.countDown()
                }
            }
            try {
                latch.await(2, TimeUnit.SECONDS)
            } catch (_: InterruptedException) {
                Thread.currentThread().interrupt()
            }
        }
    }

    /** Writes an independent scoped credential to one exact origin; never logs the credential. */
    fun setOriginCookie(originRaw: String, credential: String, maxAge: Int, timeoutMs: Long = 1800L): Boolean {
        val origin = HostUrlPolicy.normalizeHostOrigin(originRaw) ?: return false
        if (!com.winlin926.dshcarry.net.RouteAccess.validCredential(credential)) return false
        val id = UUID.randomUUID().toString()
        val latch = CountDownLatch(1)
        pendingSetOriginWaiters[id] = latch
        val message = JSONObject()
            .put("type", "setOriginCookie")
            .put("origin", origin)
            .put("credential", credential)
            .put("maxAge", maxAge)
            .put("id", id)
        if (!postCookieMessage(message)) {
            pendingSetOriginWaiters.remove(id)
            return false
        }
        return try {
            latch.await(timeoutMs.coerceAtLeast(1L), TimeUnit.MILLISECONDS)
            val ok = pendingSetOriginResults[id] == true
            if (ok) cookieCache.remove(origin)
            ok
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
            false
        } finally {
            pendingSetOriginWaiters.remove(id)
            pendingSetOriginResults.remove(id)
            synchronized(cookieCommandLock) { pendingCookieCommands.remove(message) }
        }
    }

    private fun postCookieMessage(message: JSONObject): Boolean {
        synchronized(cookieCommandLock) {
            val port = cookiePort
            if (port != null) {
                try {
                    port.postMessage(message)
                    return true
                } catch (_: RuntimeException) {
                    // Fall through to the queue; the port may be reconnecting.
                }
            }
            if (pendingCookieCommands.size >= 32) return false
            pendingCookieCommands.addLast(message)
            return true
        }
    }

    private fun sendCookieCommand(type: String, origin: String) =
        postCookieMessage(JSONObject().put("type", type).put("origin", origin))

    private fun toGeckoColorScheme(mode: AppThemeMode): Int = when (mode) {
        AppThemeMode.SYSTEM -> GeckoRuntimeSettings.COLOR_SCHEME_SYSTEM
        AppThemeMode.LIGHT -> GeckoRuntimeSettings.COLOR_SCHEME_LIGHT
        AppThemeMode.DARK -> GeckoRuntimeSettings.COLOR_SCHEME_DARK
    }

    /** Applies the selected color scheme to an active GeckoRuntime without restarting sessions. */
    fun applyPreferredColorScheme(mode: AppThemeMode) {
        val active = runtime ?: return
        val scheme = toGeckoColorScheme(mode)
        val applyAction = Runnable {
            runCatching { active.settings.setPreferredColorScheme(scheme) }
        }
        if (Looper.myLooper() == Looper.getMainLooper()) applyAction.run()
        else mainHandler.post(applyAction)
    }
}
