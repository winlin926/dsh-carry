package com.winlin926.dshcarry.data

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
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

    internal fun resetForTests(initial: AppThemeMode = AppThemeMode.SYSTEM) {
        mode = initial
        initialized = false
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

    fun needsSwCacheClear(origin: String?, globalEpoch: Long, originClearedEpoch: Long): Boolean {
        if (globalEpoch <= 0L) return false
        if (!supportsSwAssetCache(origin)) return false
        return originClearedEpoch < globalEpoch
    }
}

/**
 * Persists a monotonic cache-clear epoch so clearing web cache in Settings also wipes
 * Service Worker `dsh-rc-assets*` caches on active and future HTTPS sessions without
 * touching cookies, paired hosts, or localStorage.
 */
object AppCacheState {
    private const val PREFS_NAME = "dsh_carry_app_prefs"
    private const val KEY_CLEAR_EPOCH = "web_cache_clear_epoch"
    private const val KEY_ORIGIN_CLEARED_PREFIX = "web_cache_cleared_origin:"

    private fun prefs(context: Context) =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    private fun normalizeOrigin(origin: String?): String? =
        origin?.trim()?.trimEnd('/')?.lowercase(Locale.ROOT)?.takeIf { it.isNotEmpty() }

    private fun originKey(normalizedOrigin: String): String = KEY_ORIGIN_CLEARED_PREFIX + normalizedOrigin

    fun currentEpoch(context: Context): Long = prefs(context).getLong(KEY_CLEAR_EPOCH, 0L)

    fun bumpClearEpoch(context: Context): Long {
        val p = prefs(context)
        val next = p.getLong(KEY_CLEAR_EPOCH, 0L) + 1L
        p.edit().putLong(KEY_CLEAR_EPOCH, next).apply()
        return next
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
