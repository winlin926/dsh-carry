package com.winlin926.dshcarry.data

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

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
