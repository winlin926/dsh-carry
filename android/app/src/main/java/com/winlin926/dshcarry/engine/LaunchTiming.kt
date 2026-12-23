package com.winlin926.dshcarry.engine

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Handler
import android.os.HandlerThread
import android.os.Process
import android.os.SystemClock
import android.util.Log
import com.winlin926.dshcarry.BuildConfig
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Lightweight cold-start timeline. Marks are persisted to files/launch-timing.json so a real-device
 * run can be inspected without attaching a debugger, and mirrored to logcat under DshCarryTiming.
 */
internal object LaunchTiming {
    private const val TAG = "DshCarryTiming"
    private const val FILE_NAME = "launch-timing.json"
    private const val SCHEMA = 1

    private val lock = Any()
    private var appContext: Context? = null
    private var processStartUptimeMs = 0L
    private var sessionStartUptimeMs: Long? = null
    private var origin: String? = null
    private var events = JSONArray()
    private val writer by lazy {
        Handler(HandlerThread("carry-timing", Process.THREAD_PRIORITY_BACKGROUND).apply { start() }.looper)
    }
    private var writePending = false
    private val persist = Runnable {
        val ctx = appContext ?: return@Runnable
        val network = detectNetworkType(ctx)
        val report = synchronized(lock) {
            writePending = false
            JSONObject()
                .put("schema", SCHEMA)
                .put("version", BuildConfig.VERSION_NAME)
                .put("origin", origin ?: "")
                .put("network", network)
                .put("events", JSONArray(List(events.length()) { events.get(it) }))
        }
        runCatching { File(ctx.filesDir, FILE_NAME).writeText(report.toString()) }
            .onFailure { Log.w(TAG, "Unable to persist launch timing", it) }
    }

    fun start(context: Context) {
        synchronized(lock) {
            if (appContext != null) return
            val ctx = context.applicationContext
            appContext = ctx
            val uptime = SystemClock.uptimeMillis()
            val processStart = runCatching { Process.getStartUptimeMillis() }.getOrDefault(0L)
            processStartUptimeMs = if (processStart in 1..uptime) processStart else uptime
            sessionStartUptimeMs = null
            origin = null
            events = JSONArray()
            appendLocked("process_start", mapOf("network" to detectNetworkType(ctx)))
        }
    }

    fun beginSession(expectedOrigin: String) {
        synchronized(lock) {
            if (appContext == null) return
            if (sessionStartUptimeMs != null) {
                // Same process opened a second session (for example after going back to the host list).
                events = JSONArray()
                sessionStartUptimeMs = null
            }
            sessionStartUptimeMs = SystemClock.uptimeMillis()
            origin = expectedOrigin.takeIf { it.isNotBlank() }
            appendLocked(
                "session_activity_create",
                mapOf(
                    "origin" to (origin ?: ""),
                    "network" to detectNetworkType(appContext),
                ),
            )
        }
    }

    fun mark(name: String, fields: Map<String, Any?>? = null) {
        synchronized(lock) {
            if (appContext == null) return
            appendLocked(name, fields)
        }
    }

    private fun appendLocked(name: String, fields: Map<String, Any?>?) {
        val now = SystemClock.uptimeMillis()
        val event = JSONObject()
            .put("name", name.take(48))
            .put("atMs", (now - processStartUptimeMs).coerceAtLeast(0L))
        sessionStartUptimeMs?.let { event.put("sessionMs", (now - it).coerceAtLeast(0L)) }
        if (fields != null) {
            for ((key, value) in fields) {
                if (key == "name" || key == "atMs" || key == "sessionMs") continue
                event.put(key.take(40), value ?: JSONObject.NULL)
            }
        }
        if (events.length() >= 160) events.remove(0)
        events.put(event)
        if (!writePending) writePending = writer.postDelayed(persist, 150L)
        Log.i(TAG, event.toString())
    }

    internal fun detectNetworkType(context: Context?): String {
        val cm = context?.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return "unknown"
        val caps = runCatching { cm.getNetworkCapabilities(cm.activeNetwork) }.getOrNull() ?: return "none"
        return when {
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) -> "vpn"
            else -> "other"
        }
    }
}
