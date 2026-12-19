package com.winlin926.dshcarry.notify

import android.content.Context
import com.winlin926.dshcarry.net.HostUrlPolicy

/**
 * Persists only the background-alert switch and its single target host.
 * Cookies, credentials and heartbeat responses are never stored here: WebView's CookieManager
 * remains the sole cookie store and is read directly by [NotificationMonitorService].
 */
class NotificationPrefs(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun getEnabled(): Boolean = prefs.getBoolean(KEY_ENABLED, false)

    fun setEnabled(enabled: Boolean) {
        prefs.edit().putBoolean(KEY_ENABLED, enabled).apply()
    }

    /** Canonical origin, or null when unset or no longer accepted by [HostUrlPolicy]. */
    fun getHostOrigin(): String? =
        prefs.getString(KEY_HOST_ORIGIN, null)?.let { HostUrlPolicy.normalizeHostOrigin(it) }

    /** Display-only host name; null when unset or blank. */
    fun getHostName(): String? = prefs.getString(KEY_HOST_NAME, null)?.trim()?.takeIf { it.isNotEmpty() }

    /**
     * Stores the canonical origin and display name.
     * Returns false and leaves the previous target untouched when the origin is rejected.
     */
    fun setTarget(origin: String, name: String?): Boolean {
        val normalized = HostUrlPolicy.normalizeHostOrigin(origin) ?: return false
        prefs.edit()
            .putString(KEY_HOST_ORIGIN, normalized)
            .putString(KEY_HOST_NAME, sanitizeName(name))
            .apply()
        return true
    }

    fun clearTarget() {
        prefs.edit().remove(KEY_HOST_ORIGIN).remove(KEY_HOST_NAME).apply()
    }

    /** Clears the switch and the target. */
    fun clear() {
        prefs.edit().remove(KEY_ENABLED).remove(KEY_HOST_ORIGIN).remove(KEY_HOST_NAME).apply()
    }

    private fun sanitizeName(name: String?): String? {
        if (name == null) return null
        return name.filterNot { it.isISOControl() }.trim().take(MAX_NAME_LENGTH).takeIf { it.isNotEmpty() }
    }

    companion object {
        const val PREFS_NAME = "dsh_carry_notifications"
        const val KEY_ENABLED = "enabled"
        const val KEY_HOST_ORIGIN = "host_origin"
        const val KEY_HOST_NAME = "host_name"
        private const val MAX_NAME_LENGTH = 80
    }
}
