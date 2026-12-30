package com.winlin926.dshcarry.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.*
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.winlin926.dshcarry.BuildConfig
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.data.AppThemeMode
import com.winlin926.dshcarry.update.AppUpdatePhase
import com.winlin926.dshcarry.update.AppUpdateSnapshot
import java.util.Locale

internal val compactSettings @Composable get() = LocalConfiguration.current.screenWidthDp < 350
internal val rowInset @Composable get() = if (compactSettings) 15.dp else 18.dp

internal val settingsShape @Composable get() = RoundedCornerShape(if (compactSettings) 19.dp else 22.dp)

private enum class SettingsPage { MAIN, ABOUT, STORAGE }

@Composable
internal fun SettingsScreen(
    autoConnectLastHost: Boolean,
    backgroundKeepAlive: Boolean,
    notificationTarget: String?,
    showBatteryHint: Boolean,
    themeMode: AppThemeMode,
    storage: StorageState,
    updateSnapshot: AppUpdateSnapshot,
    checkResult: Int?,
    onBack: () -> Unit,
    onAutoConnectChange: (Boolean) -> Unit,
    onBackgroundKeepAliveChange: (Boolean) -> Unit,
    onBatteryOptimizationClick: () -> Unit,
    onThemeModeChange: (AppThemeMode) -> Unit,
    onCheckUpdates: () -> Unit,
    onOpenGithub: () -> Unit,
    onOpenReleases: () -> Unit,
) {
    var showBattery by rememberSaveable { mutableStateOf(false) }
    var page by rememberSaveable { mutableStateOf(SettingsPage.MAIN) }
    val scrollState = rememberScrollState()
    val layoutSign = if (LocalLayoutDirection.current == LayoutDirection.Rtl) -1 else 1
    val back = { page = SettingsPage.MAIN }
    BackHandler(page != SettingsPage.MAIN, onBack = back)
    LaunchedEffect(page) {
        if (page == SettingsPage.STORAGE) storage.refresh()
    }
    // Only offer the shortcut automatically when alerts become active on this screen.
    var batteryHintSeen by rememberSaveable { mutableStateOf(backgroundKeepAlive) }
    LaunchedEffect(backgroundKeepAlive) {
        if (showBatteryHint && !batteryHintSeen) {
            batteryHintSeen = true
            showBattery = true
        }
    }

    AnimatedContent(
        page,
        label = "settings page",
        transitionSpec = {
            val direction = (if (targetState == SettingsPage.MAIN) -1 else 1) * layoutSign
            (fadeIn() + slideInHorizontally { direction * it / 10 }) togetherWith
                (fadeOut() + slideOutHorizontally { -direction * it / 10 })
        },
    ) { current ->
        if (current == SettingsPage.STORAGE) {
            StorageScreen(storage, back)
            return@AnimatedContent
        }
        if (current == SettingsPage.ABOUT) {
            AboutScreen(
                onBack = back,
                onOpenGithub = onOpenGithub,
                onOpenReleases = onOpenReleases,
            )
            return@AnimatedContent
        }
        val width = Modifier.widthIn(max = 600.dp).fillMaxWidth()
        Column(Modifier.fillMaxSize().background(pageTint).systemBarsPadding(), horizontalAlignment = Alignment.CenterHorizontally) {
            SettingsTitle(R.string.action_settings, onBack)
            Column(
                width.weight(1f).verticalScroll(scrollState)
                    .padding(horizontal = pageInset + 1.dp).padding(top = 14.dp, bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(if (compactSettings) 20.dp else 24.dp),
            ) {
                SettingsGroup(R.string.settings_appearance) {
                    AppearanceSelector(themeMode, onThemeModeChange)
                }
                SettingsGroup(R.string.settings_section_connection_alerts) {
                    SettingRow(
                        stringResource(R.string.settings_auto_connect),
                        Modifier.toggleable(autoConnectLastHost, role = Role.Switch, onValueChange = onAutoConnectChange),
                    ) { SwitchIndicator(autoConnectLastHost) }
                    SettingsDivider()
                    SettingRow(
                        stringResource(R.string.settings_background_alerts),
                        Modifier.toggleable(backgroundKeepAlive, role = Role.Switch, onValueChange = onBackgroundKeepAliveChange),
                        subtitle = notificationTarget?.let {
                            stringResource(if (backgroundKeepAlive) R.string.notify_listening_to else R.string.notify_enable_for, it)
                        },
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            if (showBatteryHint) {
                                IconButton(onClick = onBatteryOptimizationClick) {
                                    Icon(painterResource(R.drawable.ic_info), stringResource(R.string.settings_battery_hint),
                                        Modifier.size(18.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                            }
                            SwitchIndicator(backgroundKeepAlive)
                        }
                    }
                }
                SettingsGroup(R.string.settings_section_general) {
                    SettingRow(
                        stringResource(R.string.storage_title),
                        Modifier.clickable(role = Role.Button) { page = SettingsPage.STORAGE },
                    ) {
                        val bytes = storage.bytes
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            when {
                                storage.clearing -> SettingValue(stringResource(R.string.settings_cache_clearing))
                                bytes != null -> SettingValue(formatCacheSize(bytes))
                                storage.busy -> SettingValue(stringResource(R.string.settings_cache_calculating))
                            }
                            SettingsChevron()
                        }
                    }
                    SettingsDivider()
                    UpdateRow(updateSnapshot, checkResult, onCheckUpdates)
                    SettingsDivider()
                    SettingRow(
                        stringResource(R.string.settings_about_app),
                        Modifier.clickable(role = Role.Button) { page = SettingsPage.ABOUT },
                    ) { SettingsChevron() }
                }
            }
        }
    }
    if (showBattery) BatteryDialog(onDismiss = { showBattery = false }, onConfirm = onBatteryOptimizationClick)
}

@Composable
internal fun SettingsTitle(title: Int, onBack: () -> Unit) {
    Row(
        Modifier.widthIn(max = 600.dp).fillMaxWidth().heightIn(min = 65.dp)
            .padding(start = 5.dp, end = 16.dp, bottom = 3.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(onClick = onBack) {
            Icon(painterResource(R.drawable.ic_arrow_back), stringResource(R.string.action_back), Modifier.size(24.dp))
        }
        Text(stringResource(title), Modifier.semantics { heading() },
            fontSize = 25.sp, lineHeight = 34.sp, fontWeight = FontWeight.Bold)
    }
}

@Composable
internal fun SettingsGroup(title: Int, content: @Composable ColumnScope.() -> Unit) {
    val colors = MaterialTheme.colorScheme
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(stringResource(title), Modifier.padding(start = rowInset).semantics { heading() },
            fontSize = 13.5.sp, lineHeight = 19.sp, fontWeight = FontWeight.Medium, color = colors.onSurfaceVariant)
        Surface(shape = settingsShape, color = colors.surface) {
            Column(Modifier.fillMaxWidth().animateContentSize(), content = content)
        }
    }
}

@Composable
private fun AppearanceSelector(selected: AppThemeMode, onSelect: (AppThemeMode) -> Unit) {
    val modes = AppThemeMode.entries
    val dark = rememberAppDarkTheme()
    val blue = Color(0xFF4689D7)
    val wash = blue.copy(alpha = if (dark) .19f else .13f)
    val accent = if (dark) Color(0xFFA7C8EF) else Color(0xFF2C6BB3)
    val wave = if (dark) accent else blue
    val tile = RoundedCornerShape(if (compactSettings) 14.dp else 17.dp)
    val direction = if (LocalLayoutDirection.current == LayoutDirection.Rtl) -1f else 1f
    val position = animateFloatAsState(selected.ordinal.toFloat(),
        tween(310, easing = CubicBezierEasing(.2f, .84f, .22f, 1f)), label = "appearance")
    val flow = animateFloatAsState(selected.ordinal * .2f, tween(680), label = "wave")
    Box(Modifier.fillMaxWidth().padding(6.dp)) {
        Spacer(
            Modifier.matchParentSize().wrapContentWidth(Alignment.Start).fillMaxWidth(1f / modes.size)
                .graphicsLayer {
                    translationX = position.value * size.width * direction
                    shape = tile
                    clip = true
                }
                .background(Brush.verticalGradient(listOf(wash.copy(alpha = wash.alpha * .81f), wash)))
                .deviceWave(wave.copy(alpha = .12f)) { flow.value }
                .deviceWave(wave.copy(alpha = .14f)) { flow.value + .38f },
        )
        Row(Modifier.fillMaxWidth().height(IntrinsicSize.Min).selectableGroup()) {
            modes.forEach { mode ->
                val checked = mode == selected
                val (icon, label, angle) = when (mode) {
                    AppThemeMode.SYSTEM -> Triple(R.drawable.ic_theme_system, R.string.settings_appearance_system, if (checked) 0f else 180f)
                    AppThemeMode.LIGHT -> Triple(R.drawable.ic_theme_light, R.string.settings_appearance_light, if (checked) 45f else 0f)
                    AppThemeMode.DARK -> Triple(R.drawable.ic_theme_dark, R.string.settings_appearance_dark, if (checked) -12f else 0f)
                }
                val rotation = animateFloatAsState(angle, tween(350), label = "appearance icon")
                val tint = if (checked) accent else MaterialTheme.colorScheme.onSurfaceVariant
                Column(
                    Modifier.weight(1f).fillMaxHeight().clip(tile)
                        .selectable(checked, role = Role.RadioButton) { if (!checked) onSelect(mode) }
                        .heightIn(min = if (compactSettings) 69.dp else 80.dp)
                        .padding(start = 4.dp, end = 4.dp, top = 8.dp, bottom = 11.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterVertically),
                ) {
                    Icon(painterResource(icon), null, Modifier.size(25.dp).graphicsLayer { rotationZ = rotation.value }, tint)
                    Text(stringResource(label), fontSize = 14.5.sp, lineHeight = 21.sp, textAlign = TextAlign.Center,
                        fontWeight = if (checked) FontWeight.SemiBold else FontWeight.Medium, color = tint)
                }
            }
        }
    }
}

@Composable
internal fun SettingsDivider() {
    HorizontalDivider(Modifier.padding(horizontal = rowInset), color = MaterialTheme.colorScheme.outlineVariant)
}

@Composable
internal fun SettingRow(
    title: String,
    modifier: Modifier,
    subtitle: String? = null,
    subtitleColor: Color = MaterialTheme.colorScheme.onSurfaceVariant,
    trailing: @Composable () -> Unit,
) {
    Row(
        modifier.fillMaxWidth().heightIn(min = if (compactSettings) 53.dp else 56.dp)
            .padding(horizontal = rowInset, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(
            Modifier.weight(1f).padding(vertical = if (compactSettings) 7.dp else 8.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Text(title, fontSize = if (compactSettings) 15.5.sp else 16.sp,
                lineHeight = 23.sp, fontWeight = FontWeight(450))
            if (subtitle != null) Text(subtitle, fontSize = 13.sp, lineHeight = 19.sp, color = subtitleColor)
        }
        trailing()
    }
}

@Composable
private fun SwitchIndicator(checked: Boolean) {
    val dark = rememberAppDarkTheme()
    val off = if (dark) Color(0xFF5E6065) else Color(0xFFC3C6CB)
    val on = if (dark) Color(0xFFD97453) else carryAccent
    val track by animateColorAsState(if (checked) on else off, tween(200), label = "switch track")
    val position = animateFloatAsState(if (checked) 1f else 0f, tween(240), label = "switch thumb")
    val size = if (compactSettings) 20.dp else 22.dp
    val travel = size - 3.dp
    val direction = if (LocalLayoutDirection.current == LayoutDirection.Rtl) -1f else 1f
    Box(Modifier.background(track, CircleShape).padding(3.dp).width(size + travel)) {
        Spacer(Modifier.size(size).graphicsLayer { translationX = direction * travel.toPx() * position.value }
            .background(Color.White, CircleShape))
    }
}

@Composable
internal fun SettingValue(value: String) {
    Text(value, color = MaterialTheme.colorScheme.onSurfaceVariant,
        fontSize = if (compactSettings) 13.5.sp else 14.5.sp, lineHeight = 22.sp)
}

@Composable
internal fun SettingsChevron() {
    Icon(painterResource(R.drawable.ic_chevron_right), null, Modifier.size(18.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
private fun UpdateRow(snapshot: AppUpdateSnapshot, checkResult: Int?, onClick: () -> Unit) {
    val phase = snapshot.phase
    val busy = snapshot.checking || phase is AppUpdatePhase.Verifying
    val status = when (phase) {
        is AppUpdatePhase.Downloading -> if (phase.waitingLabel != null) stringResource(R.string.update_preparing_badge)
            else stringResource(R.string.update_settings_downloading_badge, phase.percent)
        is AppUpdatePhase.ReadyToInstall -> stringResource(R.string.update_settings_ready_badge)
        is AppUpdatePhase.InstallFailed -> stringResource(R.string.update_failed_title)
        is AppUpdatePhase.Available -> stringResource(R.string.settings_update_available_badge, displayVersion(phase.manifest.versionName))
        is AppUpdatePhase.Verifying -> stringResource(R.string.update_install_verifying_title)
        AppUpdatePhase.Idle -> null
    }
    val colors = MaterialTheme.colorScheme
    SettingRow(
        stringResource(R.string.hostlist_check_updates),
        Modifier.clickable(enabled = phase !is AppUpdatePhase.Idle || !busy, role = Role.Button, onClick = onClick),
        subtitle = status,
        subtitleColor = when (phase) {
            is AppUpdatePhase.ReadyToInstall -> colors.secondary
            is AppUpdatePhase.InstallFailed -> colors.error
            AppUpdatePhase.Idle -> colors.onSurfaceVariant
            else -> deviceAccent
        },
    ) {
        when {
            busy -> CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = deviceAccent)
            phase !is AppUpdatePhase.Idle -> SettingsChevron()
            checkResult != null -> SettingValue(stringResource(checkResult))
            else -> SettingValue(stringResource(R.string.settings_version_label, displayVersion(BuildConfig.VERSION_NAME)))
        }
    }
}

internal fun formatCacheSize(bytes: Long): String {
    if (bytes <= 0) return "0 MB"
    if (bytes < 1024) return "$bytes B"
    val mb = bytes / (1024.0 * 1024.0)
    return when {
        mb < 0.1 -> String.format(Locale.US, "%.1f KB", bytes / 1024.0)
        mb < 1024 -> String.format(Locale.US, "%.1f MB", mb)
        else -> String.format(Locale.US, "%.1f GB", mb / 1024)
    }
}
