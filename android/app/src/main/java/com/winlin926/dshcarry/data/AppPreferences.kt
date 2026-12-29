package com.winlin926.dshcarry.data

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.ui.SessionSnapshot
import java.util.Locale

/** User-selectable appearance mode applied consistently across Compose UI and GeckoView. */
enum class AppThemeMode(val wire: String) {
    SYSTEM("system"),
    LIGHT("light"),
    DARK("dark"),
    ;

    companion object {
        fun fromWire(raw: String?): AppThemeMode = when (raw?.trim()?.lowercase()) {
            "light" -> LIGHT
            "dark" -> DARK
            else -> SYSTEM
        }
    }
}

/** Pure policy kept free of Android dependencies for JVM unit tests. */
internal object AppThemePolicy {
    fun resolveDarkTheme(mode: AppThemeMode, systemDark: Boolean): Boolean = when (mode) {
        AppThemeMode.SYSTEM -> systemDark
        AppThemeMode.LIGHT -> false
        AppThemeMode.DARK -> true
    }
}

/**
 * Process-wide reactive theme preference backed by SharedPreferences.
 * Updating [set] immediately recomposes every active Compose screen.
 */
object AppThemeState {
    private const val PREFS_NAME = "dsh_carry_app_prefs"
    private const val KEY_THEME_MODE = "theme_mode"

    @Volatile
    private var initialized = false

    var mode by mutableStateOf(AppThemeMode.SYSTEM)
        private set

    fun init(context: Context) {
        if (initialized) return
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        mode = AppThemeMode.fromWire(prefs.getString(KEY_THEME_MODE, null))
        initialized = true
    }

    fun set(context: Context, next: AppThemeMode) {
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        prefs.edit().putString(KEY_THEME_MODE, next.wire).apply()
        mode = next
        initialized = true
    }
}

/** Pure policy for tracking Service Worker asset cache clears across origins. */
internal object AppCachePolicy {
    private val LOOPBACK_HTTP = Regex("^http://(?:127\\.0\\.0\\.1|localhost|\\[::1])(?::\\d+)?(?:/.*)?$")

    /** Service Worker asset caches exist in secure contexts (HTTPS or loopback HTTP). */
    fun supportsSwAssetCache(origin: String?): Boolean {
        val trimmed = origin?.trim()?.lowercase(Locale.ROOT) ?: return false
        return trimmed.startsWith("https://") || LOOPBACK_HTTP.matches(trimmed)
    }

    /** Offline SW shell launches require a canonical HTTPS origin. */
    fun supportsCachedShell(origin: String?): Boolean {
        val trimmed = origin?.trim()?.lowercase(Locale.ROOT) ?: return false
        return trimmed.startsWith("https://")
    }

    fun needsSwCacheClear(origin: String?, globalEpoch: Long, originClearedEpoch: Long): Boolean {
        if (globalEpoch <= 0L) return false
        if (!supportsSwAssetCache(origin)) return false
        return originClearedEpoch < globalEpoch
    }
}

/** Pure policy for choosing a single canonical HTTPS origin with a confirmed SW shell cache. */
internal object CachedShellLaunchPolicy {
    fun canonicalOrigin(
        host: HostRecord?,
        isRevoked: (String) -> Boolean,
        hasCachedShell: (String) -> Boolean,
    ): String? {
        if (host == null) return null
        fun eligible(origin: String): Boolean =
            AppCachePolicy.supportsCachedShell(origin) &&
                host.allows(origin) &&
                !isRevoked(origin) &&
                hasCachedShell(origin)
        if (eligible(host.origin)) return host.origin
        val routes = host.allowedRoutes
        return routes.firstOrNull { it.type == HostRouteType.PUBLIC && eligible(it.origin) }?.origin
            ?: routes.firstOrNull { it.type == HostRouteType.SELF_HOSTED && eligible(it.origin) }?.origin
            ?: routes.firstOrNull { eligible(it.origin) }?.origin
    }
}

/**
 * Persists a monotonic cache-clear epoch and confirmed HTTPS SW-shell origins so clearing
 * web cache in Settings also wipes Service Worker `dsh-rc-assets*` caches, cached-shell
 * flags, and encrypted frame snapshots without touching cookies, paired hosts, or localStorage.
 */
object AppCacheState {
    private const val PREFS_NAME = "dsh_carry_app_prefs"
    private const val KEY_CLEAR_EPOCH = "web_cache_clear_epoch"
    private const val KEY_ORIGIN_CLEARED_PREFIX = "web_cache_cleared_origin:"
    private const val KEY_SHELL_CACHED_ORIGINS = "shell_cached_origins"

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    private fun normalizeOrigin(origin: String?): String? =
        origin?.trim()?.trimEnd('/')?.lowercase(Locale.ROOT)?.takeIf { it.isNotEmpty() }

    private fun originKey(normalizedOrigin: String): String = KEY_ORIGIN_CLEARED_PREFIX + normalizedOrigin

    fun currentEpoch(context: Context): Long = prefs(context).getLong(KEY_CLEAR_EPOCH, 0L)

    fun bumpClearEpoch(context: Context): Long {
        val p = prefs(context)
        val next = p.getLong(KEY_CLEAR_EPOCH, 0L) + 1L
        p.edit()
            .putLong(KEY_CLEAR_EPOCH, next)
            .remove(KEY_SHELL_CACHED_ORIGINS)
            .apply()
        SessionSnapshot.deleteAll(context)
        return next
    }

    fun hasCachedShell(context: Context, origin: String?): Boolean {
        val normalized = normalizeOrigin(origin) ?: return false
        if (!AppCachePolicy.supportsCachedShell(normalized)) return false
        if (needsSwCacheClear(context, normalized)) return false
        val saved = prefs(context).getStringSet(KEY_SHELL_CACHED_ORIGINS, null) ?: return false
        return normalized in saved
    }

    fun markShellCached(context: Context, origin: String?) {
        val normalized = normalizeOrigin(origin) ?: return
        if (!AppCachePolicy.supportsCachedShell(normalized)) return
        if (needsSwCacheClear(context, normalized)) return
        val p = prefs(context)
        val existing = p.getStringSet(KEY_SHELL_CACHED_ORIGINS, null)
        if (existing != null && normalized in existing) return
        val updated = HashSet<String>(existing.orEmpty()).apply { add(normalized) }
        p.edit().putStringSet(KEY_SHELL_CACHED_ORIGINS, updated).apply()
    }

    fun clearShellCachedOrigin(context: Context, origin: String?) {
        val normalized = normalizeOrigin(origin) ?: return
        clearShellCachedOrigins(context, listOf(normalized))
    }

    fun clearShellCachedOrigins(context: Context, origins: Collection<String>) {
        if (origins.isEmpty()) return
        val targets = origins.mapNotNull(::normalizeOrigin).toSet()
        if (targets.isEmpty()) return
        val p = prefs(context)
        val existing = p.getStringSet(KEY_SHELL_CACHED_ORIGINS, null) ?: return
        val updated = HashSet<String>(existing)
        if (updated.removeAll(targets)) {
            if (updated.isEmpty()) p.edit().remove(KEY_SHELL_CACHED_ORIGINS).apply()
            else p.edit().putStringSet(KEY_SHELL_CACHED_ORIGINS, updated).apply()
        }
    }

    fun needsSwCacheClear(context: Context, origin: String?): Boolean {
        val normalized = normalizeOrigin(origin) ?: return false
        if (!AppCachePolicy.supportsSwAssetCache(normalized)) return false
        val p = prefs(context)
        val global = p.getLong(KEY_CLEAR_EPOCH, 0L)
        val cleared = p.getLong(originKey(normalized), 0L)
        return AppCachePolicy.needsSwCacheClear(normalized, global, cleared)
    }

    fun markSwCacheCleared(context: Context, origin: String?, epoch: Long = currentEpoch(context)) {
        val normalized = normalizeOrigin(origin) ?: return
        if (!AppCachePolicy.supportsSwAssetCache(normalized) || epoch <= 0L) return
        val p = prefs(context)
        val existing = p.getLong(originKey(normalized), 0L)
        if (epoch > existing) {
            p.edit().putLong(originKey(normalized), epoch).apply()
        }
    }
}
