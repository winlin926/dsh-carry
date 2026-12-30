package com.winlin926.dshcarry.ui

import android.app.Activity
import android.app.Application
import android.content.res.Configuration
import android.content.res.Resources
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.data.AppThemePolicy
import com.winlin926.dshcarry.data.AppThemeState

private val LightColors = lightColorScheme(
    primary = Color(0xFFD97757),
    onPrimary = Color(0xFFFFFFFF),
    primaryContainer = Color(0xFFFBEBE5),
    onPrimaryContainer = Color(0xFFB84D2C),
    secondary = Color(0xFF16845C),
    onSecondary = Color(0xFFFFFFFF),
    secondaryContainer = Color(0xFFE3F3EC),
    onSecondaryContainer = Color(0xFF0F5E41),
    tertiary = Color(0xFF7050C8),
    onTertiary = Color(0xFFFFFFFF),
    tertiaryContainer = Color(0xFFEFEAFB),
    onTertiaryContainer = Color(0xFF5537A6),
    background = Color(0xFFF5F6F7),
    onBackground = Color(0xFF0F1115),
    surface = Color(0xFFFFFFFF),
    onSurface = Color(0xFF0F1115),
    surfaceVariant = Color(0xFFF0F1F2),
    onSurfaceVariant = Color(0xFF61666B),
    // No tonal tint: elevated surfaces/dialogs must stay pure white / #2C2C2E, never pink.
    surfaceTint = Color.Transparent,
    inverseSurface = Color(0xFF2C2C2E),
    inverseOnSurface = Color(0xFFF9FAFB),
    inversePrimary = Color(0xFFF3A385),
    outline = Color(0xFFDCDFE4),
    outlineVariant = Color(0xFFE7E9EC),
    error = Color(0xFFB34337),
    onError = Color(0xFFFFFFFF),
    errorContainer = Color(0xFFFBE9E7),
    onErrorContainer = Color(0xFF7A1F17),
    surfaceContainerLowest = Color(0xFFFFFFFF),
    surfaceContainerLow = Color(0xFFFAFAFA),
    surfaceContainer = Color(0xFFF5F6F7),
    surfaceContainerHigh = Color(0xFFF0F1F2),
    surfaceContainerHighest = Color(0xFFEAEBED),
)

private val DarkColors = darkColorScheme(
    primary = Color(0xFFD97757),
    onPrimary = Color(0xFFFFFFFF),
    primaryContainer = Color(0xFF4A2A20),
    onPrimaryContainer = Color(0xFFF3A385),
    secondary = Color(0xFF52C997),
    onSecondary = Color(0xFF0B2B1E),
    secondaryContainer = Color(0xFF1E3B30),
    onSecondaryContainer = Color(0xFF9FE3C4),
    tertiary = Color(0xFFB7A5F5),
    onTertiary = Color(0xFF2B1E55),
    tertiaryContainer = Color(0xFF352C52),
    onTertiaryContainer = Color(0xFFD9CDFA),
    background = Color(0xFF151517),
    onBackground = Color(0xFFF9FAFB),
    surface = Color(0xFF2C2C2E),
    onSurface = Color(0xFFF9FAFB),
    surfaceVariant = Color(0xFF353638),
    onSurfaceVariant = Color(0xFFCFD3D6),
    surfaceTint = Color.Transparent,
    inverseSurface = Color(0xFFF5F6F7),
    inverseOnSurface = Color(0xFF0F1115),
    inversePrimary = Color(0xFFB84D2C),
    outline = Color(0xFF48494D),
    outlineVariant = Color(0xFF3D3E41),
    error = Color(0xFFEF9181),
    onError = Color(0xFF3B0D07),
    errorContainer = Color(0xFF4E211B),
    onErrorContainer = Color(0xFFF7B6A8),
    surfaceContainerLowest = Color(0xFF1B1B1C),
    surfaceContainerLow = Color(0xFF232324),
    surfaceContainer = Color(0xFF2C2C2E),
    surfaceContainerHigh = Color(0xFF333436),
    surfaceContainerHighest = Color(0xFF3A3B3E),
)

@Composable
fun rememberAppDarkTheme(): Boolean =
    AppThemePolicy.resolveDarkTheme(AppThemeState.mode, isSystemInDarkTheme())

@Composable
fun DshCarryTheme(darkTheme: Boolean = rememberAppDarkTheme(), content: @Composable () -> Unit) {
    DshOverlayTheme(darkTheme) {
        // Paint the themed canvas from the very first Compose frame to match the cold-start window.
        Surface(
            modifier = Modifier.fillMaxSize(),
            color = MaterialTheme.colorScheme.background,
            content = content,
        )
    }
}

/** No full-screen Surface: the browser below must stay visible and receive touches. */
@Composable
internal fun DshOverlayTheme(darkTheme: Boolean = rememberAppDarkTheme(), content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = if (darkTheme) DarkColors else LightColors, content = content)
}

/** True when the effective app appearance (explicit override or system) is dark. */
internal fun isNightMode(resources: Resources): Boolean {
    val systemDark = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
    return AppThemePolicy.resolveDarkTheme(AppThemeState.mode, systemDark)
}

/** Gecko reads the caret accent from the application theme when it refreshes system colors. */
internal fun Application.syncGeckoAccent() {
    setTheme(if (isNightMode(resources)) R.style.Theme_DshCarry_GeckoDark else R.style.Theme_DshCarry_GeckoLight)
}

/** Keeps status/navigation bar icon contrast in sync with the canvas, including live theme changes. */
internal fun Activity.syncSystemBarIcons(darkTheme: Boolean = isNightMode(resources)) {
    WindowCompat.getInsetsController(window, window.decorView).apply {
        isAppearanceLightStatusBars = !darkTheme
        isAppearanceLightNavigationBars = !darkTheme
    }
}

internal val pageTint = Brush.verticalGradient(0f to Color(0x0A4693DF), .32f to Color.Transparent)
internal val pageInset @Composable get() = if (LocalConfiguration.current.screenWidthDp < 350) 12.dp else 16.dp

internal val carryAccent: Color
    @Composable get() = if (rememberAppDarkTheme()) Color(0xFFF2997E) else Color(0xFFCC5733)

internal val deviceBlue = Color(0xFF268BDC)
internal val pairingBlue = Color(0xFF1068C8)
internal val deviceAccent: Color
    @Composable get() = if (rememberAppDarkTheme()) Color(0xFF73C2FF) else pairingBlue

/** DSH page canvas behind the edge-to-edge WebView: white in light, matching the pairing page in dark. */
@Composable
fun dshPageBackground(): Color = pageBackground(rememberAppDarkTheme())

internal fun pageBackground(dark: Boolean): Color = if (dark) Color(0xFF151517) else Color(0xFFFFFFFF)
