package com.winlin926.dshcarry.engine

import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.winlin926.dshcarry.BuildConfig
import com.winlin926.dshcarry.data.AppCacheState
import com.winlin926.dshcarry.data.AppThemeMode
import com.winlin926.dshcarry.data.AppThemeState
import com.winlin926.dshcarry.net.HostUrlPolicy
import com.winlin926.dshcarry.util.MainProcessGuard
import org.json.JSONObject
import org.mozilla.geckoview.GeckoRuntime
import org.mozilla.geckoview.GeckoRuntimeSettings
import org.mozilla.geckoview.StorageController
import org.mozilla.geckoview.WebExtension
import java.io.File
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * Pure-JVM RAM memo of mirrored `dsh_rc` credentials between canonical and LAN origins.
 * Never persisted to disk or logged.
 */
internal class CookieMirrorMemo {
    private val memo = ConcurrentHashMap<String, String>()

    fun canSkip(fromOrigin: String, toOrigin: String, fromHeader: String?, toHeader: String?): Boolean {
        if (fromOrigin == toOrigin) return true
        val fromVal = extractDshRc(fromHeader) ?: return false
        val toVal = extractDshRc(toHeader)
        if (toVal != null && toVal == fromVal) return true
        return memo[key(fromOrigin, toOrigin)] == fromVal
    }

    fun recordMirrored(fromOrigin: String, toOrigin: String, fromHeader: String?) {
        val fromVal = extractDshRc(fromHeader) ?: return
        memo[key(fromOrigin, toOrigin)] = fromVal
    }

    fun invalidateOrigin(origin: String) {
        val prefix = "$origin\u0000"
        val suffix = "\u0000$origin"
        val it = memo.entries.iterator()
        while (it.hasNext()) {
            val k = it.next().key
            if (k.startsWith(prefix) || k.endsWith(suffix)) {
                it.remove()
            }
        }
    }

    fun clear() {
        memo.clear()
    }

    companion object {
        private fun key(fromOrigin: String, toOrigin: String): String = "$fromOrigin\u0000$toOrigin"

        fun extractDshRc(cookieHeader: String?): String? {
            if (cookieHeader.isNullOrBlank()) return null
            for (segment in cookieHeader.split(';')) {
                val eq = segment.indexOf('=')
                if (eq <= 0) continue
                val name = segment.substring(0, eq).trim()
                if (name == "dsh_rc") {
                    val value = segment.substring(eq + 1).trim()
                    return value.takeIf { it.isNotEmpty() }
                }
            }
            return null
        }
    }
}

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
    private val CREDENTIAL_PATTERN = Regex("^[A-Za-z0-9_-]{1,64}\\.[A-Za-z0-9_-]{16,128}$")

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
    private val cookieMirrorMemo = CookieMirrorMemo()
    private val pendingCookieWaiters = ConcurrentHashMap<String, CountDownLatch>()
    private val pendingCookieResults = ConcurrentHashMap<String, String>()
    private val cookieCommandLock = Any()
    private val pendingCookieCommands = ArrayDeque<JSONObject>()
    private val pendingMirrorWaiters = ConcurrentHashMap<String, CountDownLatch>()
    private val pendingMirrorResults = ConcurrentHashMap<String, Boolean>()
    private val pendingSetOriginWaiters = ConcurrentHashMap<String, CountDownLatch>()
    private val pendingSetOriginResults = ConcurrentHashMap<String, Boolean>()
    private val trackedOrigins = ConcurrentHashMap.newKeySet<String>()

    // A built-in extension update can deliver two ports in the same main-loop turn.
    // Keep commands queued until the replacement port has settled.
    private var connectingPort: WebExtension.Port? = null
    private val activateBridge = Runnable {
        val port = connectingPort ?: return@Runnable
        connectingPort = null
        val queued = synchronized(cookieCommandLock) {
            cookiePort = port
            pendingCookieCommands.toList().also { pendingCookieCommands.clear() }
        }
        LaunchTiming.mark("bridge_port_ready")
        for (message in queued) runCatching { port.postMessage(message) }
        for (origin in trackedOrigins) sendCookieCommand("trackOrigin", origin, requestId = null)
    }

    private val cookiePortDelegate = object : WebExtension.PortDelegate {
        override fun onPortMessage(message: Any, port: WebExtension.Port) {
            val json = message as? JSONObject ?: return
            val type = json.optString("type")
            if (type == "cookieMirrorResult") {
                val id = json.optString("id", "")
                pendingMirrorWaiters[id]?.let { waiter ->
                    pendingMirrorResults[id] = json.optBoolean("ok", false)
                    if (pendingMirrorWaiters.remove(id, waiter)) waiter.countDown()
                    else pendingMirrorResults.remove(id)
                }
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
            val cookie = json.optString("cookie", "")
            val previous = cookieCache[origin]
            if (cookie.isNotEmpty()) {
                cookieCache[origin] = cookie
            } else {
                cookieCache.remove(origin)
            }
            if (cookie.isEmpty() || CookieMirrorMemo.extractDshRc(previous) != CookieMirrorMemo.extractDshRc(cookie)) {
                cookieMirrorMemo.invalidateOrigin(origin)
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
            synchronized(cookieCommandLock) {
                if (cookiePort === port) cookiePort = null
            }
        }
    }

    private val cookieMessageDelegate = object : WebExtension.MessageDelegate {
        override fun onConnect(port: WebExtension.Port) {
            if (port.sender.environmentType != WebExtension.MessageSender.ENV_TYPE_EXTENSION) {
                port.disconnect()
                return
            }
            val replacing = synchronized(cookieCommandLock) {
                (cookiePort != null || connectingPort != null).also { cookiePort = null }
            }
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
        trackedOrigins.add(normalized)
        val ctx = appContext ?: return
        ensureBridgeExtension(ctx) {
            sendCookieCommand("trackOrigin", normalized, requestId = null)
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
    fun getCookieHeader(urlOrOrigin: String, allowRuntimeBoot: Boolean = true): String? {
        val origin = HostUrlPolicy.normalizeHostOrigin(urlOrOrigin) ?: return null
        val cached = getCachedCookieHeader(origin)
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
        pendingCookieWaiters[requestId] = latch
        val posted = mainHandler.post {
            ensureBridgeExtension(ctx) { ext ->
                if (ext == null) {
                    pendingCookieWaiters.remove(requestId)?.countDown()
                } else if (!sendCookieCommand("getCookies", origin, requestId)) {
                    // Background port is still connecting; retry briefly once ready.
                    mainHandler.postDelayed({
                        if (!sendCookieCommand("getCookies", origin, requestId)) {
                            pendingCookieWaiters.remove(requestId)?.countDown()
                        }
                    }, 350L)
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
        }
        val fetched = pendingCookieResults.remove(requestId)
        return fetched?.takeIf { it.isNotEmpty() } ?: getCachedCookieHeader(origin)
    }

    fun clearDataForOrigin(origin: String) {
        val normalized = HostUrlPolicy.normalizeHostOrigin(origin) ?: return
        cookieCache.remove(normalized)
        cookieMirrorMemo.invalidateOrigin(normalized)
        trackedOrigins.remove(normalized)
        val host = Uri.parse(normalized).host ?: return
        val ctx = appContext ?: return
        val clearAction = Runnable {
            sendCookieCommand("forgetOrigin", normalized, requestId = null)
            val rt = runtime ?: getOrCreate(ctx)
            rt.storageController.clearDataFromHost(host, StorageController.ClearFlags.ALL)
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
            clearAction.run()
        } else {
            val done = AtomicReference<Boolean>(false)
            val latch = CountDownLatch(1)
            mainHandler.post {
                try {
                    clearAction.run()
                    done.set(true)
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

    /** Copies the paired gateway credential to a verified LAN origin for fast cold-start entry. */
    fun mirrorCookie(fromRaw: String, toRaw: String, timeoutMs: Long = 450L): Boolean {
        val from = HostUrlPolicy.normalizeHostOrigin(fromRaw) ?: return false
        val to = HostUrlPolicy.normalizeHostOrigin(toRaw) ?: return false
        if (!from.startsWith("https://") || !to.startsWith("https://")) return false
        if (from == to) return true
        if (cookieMirrorMemo.canSkip(from, to, cookieCache[from], cookieCache[to])) {
            LaunchTiming.mark("cookie_mirror_memo_hit", mapOf("skipped" to true))
            return true
        }
        val id = UUID.randomUUID().toString()
        val latch = CountDownLatch(1)
        pendingMirrorWaiters[id] = latch
        val message = JSONObject()
            .put("type", "mirrorCookie")
            .put("origin", from)
            .put("toOrigin", to)
            .put("id", id)
        if (!postCookieMessage(message)) {
            pendingMirrorWaiters.remove(id)
            return false
        }
        return try {
            latch.await(timeoutMs.coerceAtLeast(1L), TimeUnit.MILLISECONDS)
            val ok = pendingMirrorResults[id] == true
            if (ok) cookieMirrorMemo.recordMirrored(from, to, cookieCache[from])
            ok
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
            false
        } finally {
            pendingMirrorWaiters.remove(id)
            pendingMirrorResults.remove(id)
            synchronized(cookieCommandLock) { pendingCookieCommands.remove(message) }
        }
    }

    /** Writes an independent scoped credential to one exact origin; never logs the credential. */
    fun setOriginCookie(originRaw: String, credential: String, timeoutMs: Long = 1800L): Boolean {
        val origin = HostUrlPolicy.normalizeHostOrigin(originRaw) ?: return false
        if (!CREDENTIAL_PATTERN.matches(credential)) return false
        val id = UUID.randomUUID().toString()
        val latch = CountDownLatch(1)
        pendingSetOriginWaiters[id] = latch
        val message = JSONObject()
            .put("type", "setOriginCookie")
            .put("origin", origin)
            .put("credential", credential)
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

    /** Arms or clears the one-time LAN pairing bootstrap public key in the bridge extension. */
    fun setPairingBootstrapKey(publicOrigin: String, spkiBase64: String?) {
        val origin = HostUrlPolicy.normalizeHostOrigin(publicOrigin) ?: return
        val message = JSONObject()
            .put("type", "setPairingBootstrapKey")
            .put("origin", origin)
            .put("key", spkiBase64 ?: JSONObject.NULL)
        postCookieMessage(message)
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

    private fun sendCookieCommand(type: String, origin: String, requestId: String?): Boolean {
        val msg = JSONObject()
            .put("type", type)
            .put("origin", origin)
        if (requestId != null) msg.put("id", requestId)
        return postCookieMessage(msg)
    }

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

    private val PRESERVED_CACHE_DIRS = CachePreservationPolicy.PRESERVED_CACHE_DIRS

    /**
     * Estimates web/HTTP cache disk usage (excluding in-progress update APKs and staged upload files).
     * Safe to call from a background thread.
     */
    fun calculateWebCacheBytes(context: Context): Long {
        val ctx = context.applicationContext ?: context
        var total = 0L
        ctx.cacheDir?.listFiles()?.forEach { child ->
            if (child.name !in PRESERVED_CACHE_DIRS) {
                total += directoryBytes(child)
            }
        }
        findGeckoCacheDirs(ctx).forEach { dir ->
            total += directoryBytes(dir)
        }
        return total
    }

    /**
     * Read-only probe for whether any GeckoView origin currently holds Service Worker CacheStorage files.
     * Never deletes QuotaManager files directly on disk; clearing happens through the Cache API / SW.
     */
    fun hasStoredSwCaches(context: Context): Boolean {
        val ctx = context.applicationContext ?: context
        val mozillaDir = File(ctx.filesDir, "mozilla")
        if (!mozillaDir.isDirectory) return false
        mozillaDir.listFiles()?.forEach { profile ->
            val defaultStorage = File(profile, "storage/default")
            if (!defaultStorage.isDirectory) return@forEach
            defaultStorage.listFiles()?.forEach { originDir ->
                val cacheDir = File(originDir, "cache")
                if (cacheDir.isDirectory && directoryBytes(cacheDir) > 0L) return true
            }
        }
        return false
    }

    /**
     * Clears network and image caches and bumps the Service Worker asset-cache clear epoch
     * while preserving cookies, localStorage, and paired hosts.
     * Invokes [onComplete] on the main thread when finished.
     */
    fun clearWebCaches(context: Context, onComplete: (Boolean) -> Unit) {
        val ctx = context.applicationContext ?: context
        AppCacheState.bumpClearEpoch(ctx)
        val clearDiskCaches = {
            Thread({
                ctx.cacheDir?.listFiles()?.forEach { child ->
                    if (child.name !in PRESERVED_CACHE_DIRS) {
                        runCatching { child.deleteRecursively() }
                    }
                }
                findGeckoCacheDirs(ctx).forEach { dir ->
                    dir.listFiles()?.forEach { child -> runCatching { child.deleteRecursively() } }
                }
                mainHandler.post { onComplete(true) }
            }, "dsh-clear-cache").apply { isDaemon = true }.start()
        }
        val active = runtime
        if (active == null) {
            clearDiskCaches()
            return
        }
        val runClear = Runnable {
            try {
                active.storageController.clearData(StorageController.ClearFlags.ALL_CACHES).accept(
                    { clearDiskCaches() },
                    { clearDiskCaches() },
                )
            } catch (_: Throwable) {
                clearDiskCaches()
            }
        }
        if (Looper.myLooper() == Looper.getMainLooper()) runClear.run()
        else mainHandler.post(runClear)
    }

    private fun findGeckoCacheDirs(context: Context): List<File> {
        val mozillaDir = File(context.filesDir, "mozilla")
        if (!mozillaDir.isDirectory) return emptyList()
        val found = ArrayList<File>()
        mozillaDir.listFiles()?.forEach { profile ->
            if (!profile.isDirectory) return@forEach
            for (name in listOf("cache2", "startupCache", "shader-cache")) {
                val candidate = File(profile, name)
                if (candidate.isDirectory) found.add(candidate)
            }
        }
        return found
    }

    private fun directoryBytes(file: File): Long {
        if (!file.exists()) return 0L
        if (file.isFile) return file.length().coerceAtLeast(0L)
        var sum = 0L
        val children = file.listFiles() ?: return 0L
        for (child in children) {
            sum += directoryBytes(child)
        }
        return sum
    }
}
