package com.winlin926.dshcarry.ui

import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.winlin926.dshcarry.BuildConfig
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.data.AppThemeMode
import com.winlin926.dshcarry.update.AppUpdatePhase
import com.winlin926.dshcarry.update.AppUpdateSnapshot
import java.util.Locale

private enum class SettingsDialog { CLEAR_CACHE, ABOUT }

@Composable
internal fun SettingsScreen(
    autoConnectLastHost: Boolean,
    backgroundKeepAlive: Boolean,
    notificationTarget: String?,
    showBatteryHint: Boolean,
    themeMode: AppThemeMode,
    cacheBytes: Long?,
    clearingCache: Boolean,
    updateSnapshot: AppUpdateSnapshot,
    checkResult: Int?,
    onBack: () -> Unit,
    onAutoConnectChange: (Boolean) -> Unit,
    onBackgroundKeepAliveChange: (Boolean) -> Unit,
    onBatteryOptimizationClick: () -> Unit,
    onThemeModeChange: (AppThemeMode) -> Unit,
    onClearCache: () -> Unit,
    onCheckUpdates: () -> Unit,
    onOpenGithub: () -> Unit,
) {
    var dialog by rememberSaveable { mutableStateOf<SettingsDialog?>(null) }
    val colors = MaterialTheme.colorScheme
    Column(Modifier.fillMaxSize().background(pageTint).systemBarsPadding(), horizontalAlignment = Alignment.CenterHorizontally) {
        Row(
            Modifier.widthIn(max = 600.dp).fillMaxWidth().heightIn(min = 68.dp).padding(horizontal = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(onClick = onBack) {
                Icon(painterResource(R.drawable.ic_arrow_back), stringResource(R.string.action_back), Modifier.size(23.dp))
            }
            Text(stringResource(R.string.action_settings), Modifier.semantics { heading() },
                fontSize = 24.sp, fontWeight = FontWeight.Bold)
        }
        Column(
            Modifier.widthIn(max = 600.dp).fillMaxWidth().weight(1f).verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp).padding(top = 6.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(24.dp),
        ) {
            SettingsGroup(R.string.settings_appearance) {
                AppearanceSelector(themeMode, onThemeModeChange)
            }
            SettingsGroup(R.string.settings_section_connection_alerts) {
                SwitchRow(R.drawable.ic_auto_connect, R.string.settings_auto_connect, autoConnectLastHost, onAutoConnectChange)
                SettingsDivider()
                SwitchRow(R.drawable.ic_bell, R.string.settings_background_alerts, backgroundKeepAlive, onBackgroundKeepAliveChange,
                    subtitle = notificationTarget?.let {
                        stringResource(if (backgroundKeepAlive) R.string.notify_listening_to else R.string.notify_enable_for, it)
                    },
                )
                if (showBatteryHint) {
                    Row(
                        Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onBatteryOptimizationClick)
                            .heightIn(min = 48.dp).padding(start = 50.dp, end = 18.dp, bottom = 8.dp),
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text(stringResource(R.string.settings_battery_hint), Modifier.weight(1f),
                            color = colors.onPrimaryContainer, fontSize = 13.sp, lineHeight = 19.sp)
                        Icon(painterResource(R.drawable.ic_open_external), null, Modifier.size(16.dp), tint = colors.onPrimaryContainer)
                    }
                }
            }
            SettingsGroup(R.string.settings_section_general) {
                val cacheLabel = when {
                    clearingCache -> stringResource(R.string.settings_cache_clearing)
                    cacheBytes == null -> stringResource(R.string.settings_cache_calculating)
                    else -> formatCacheSize(cacheBytes)
                }
                ActionRow(R.drawable.ic_trash, R.string.settings_web_cache, cacheLabel,
                    enabled = cacheBytes != null && !clearingCache) { dialog = SettingsDialog.CLEAR_CACHE }
                SettingsDivider()
                UpdateRow(updateSnapshot, checkResult, onCheckUpdates)
                SettingsDivider()
                ActionRow(R.drawable.ic_info, R.string.settings_about_app) { dialog = SettingsDialog.ABOUT }
            }
            Text(
                stringResource(R.string.app_name) + "  ·  " + stringResource(R.string.settings_version_label, BuildConfig.VERSION_NAME),
                Modifier.align(Alignment.CenterHorizontally), fontSize = 13.sp, color = colors.onSurfaceVariant,
            )
        }
    }
    when (dialog) {
        SettingsDialog.CLEAR_CACHE -> AlertDialog(
            onDismissRequest = { dialog = null },
            containerColor = colors.surface,
            title = { Text(stringResource(R.string.settings_clear_cache_title)) },
            text = { Text(stringResource(R.string.settings_clear_cache_message)) },
            confirmButton = {
                TextButton(onClick = { dialog = null; onClearCache() }) {
                    Text(stringResource(R.string.settings_clear_cache_confirm), color = colors.error)
                }
            },
            dismissButton = {
                TextButton(onClick = { dialog = null }) { Text(stringResource(R.string.action_cancel), color = colors.onSurfaceVariant) }
            },
        )
        SettingsDialog.ABOUT -> AboutSheet(onDismiss = { dialog = null }, onOpenGithub = {
            dialog = null
            onOpenGithub()
        })
        null -> Unit
    }
}

@Composable
private fun SettingsGroup(title: Int, content: @Composable ColumnScope.() -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(stringResource(title), Modifier.padding(start = 4.dp).semantics { heading() },
            fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
        Surface(
            shape = RoundedCornerShape(20.dp), color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
        ) {
            Column(Modifier.fillMaxWidth().animateContentSize(), content = content)
        }
    }
}

@Composable
private fun AppearanceSelector(selected: AppThemeMode, onSelect: (AppThemeMode) -> Unit) {
    val modes = AppThemeMode.entries
    val colors = MaterialTheme.colorScheme
    val position = animateFloatAsState(selected.ordinal.toFloat(), tween(220), label = "appearance")
    Row(
        Modifier.fillMaxWidth().height(IntrinsicSize.Min).padding(6.dp).selectableGroup().drawBehind {
            val width = size.width / modes.size
            val index = if (layoutDirection == LayoutDirection.Rtl) modes.lastIndex - position.value else position.value
            drawRoundRect(colors.primaryContainer, Offset(width * index, 0f), Size(width, size.height), CornerRadius(15.dp.toPx()))
        },
    ) {
        modes.forEach { mode ->
            val (icon, label) = when (mode) {
                AppThemeMode.SYSTEM -> R.drawable.ic_theme_system to R.string.settings_appearance_system
                AppThemeMode.LIGHT -> R.drawable.ic_theme_light to R.string.settings_appearance_light
                AppThemeMode.DARK -> R.drawable.ic_theme_dark to R.string.settings_appearance_dark
            }
            val checked = mode == selected
            Column(
                Modifier.weight(1f).fillMaxHeight().clip(RoundedCornerShape(15.dp))
                    .selectable(checked, role = Role.RadioButton) { if (!checked) onSelect(mode) }
                    .padding(horizontal = 4.dp, vertical = 13.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(7.dp, Alignment.CenterVertically),
            ) {
                Icon(painterResource(icon), null, Modifier.size(24.dp), tint = if (checked) carryAccent else colors.onSurfaceVariant)
                Text(stringResource(label), fontSize = 14.sp, lineHeight = 20.sp, textAlign = TextAlign.Center,
                    fontWeight = if (checked) FontWeight.SemiBold else FontWeight.Medium,
                    color = if (checked) colors.onPrimaryContainer else colors.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun SettingsDivider() {
    HorizontalDivider(Modifier.padding(start = 50.dp, end = 16.dp), color = MaterialTheme.colorScheme.outlineVariant)
}

@Composable
private fun SettingRow(
    icon: Int, title: Int, modifier: Modifier, subtitle: String? = null,
    iconColor: Color = MaterialTheme.colorScheme.onSurface,
    trailing: @Composable () -> Unit,
) {
    Row(
        modifier.fillMaxWidth().heightIn(min = 62.dp).padding(horizontal = 16.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Icon(painterResource(icon), null, Modifier.size(22.dp), tint = iconColor)
        Column(Modifier.weight(1f)) {
            Text(stringResource(title), fontSize = 15.sp, lineHeight = 22.sp, fontWeight = FontWeight.Medium)
            if (subtitle != null) Text(subtitle, fontSize = 13.sp, lineHeight = 19.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        trailing()
    }
}

@Composable
private fun SwitchRow(icon: Int, title: Int, checked: Boolean, onChange: (Boolean) -> Unit, subtitle: String? = null) {
    SettingRow(icon, title, Modifier.toggleable(checked, role = Role.Switch, onValueChange = onChange), subtitle,
        iconColor = if (checked) carryAccent else MaterialTheme.colorScheme.onSurface) {
        Switch(
            checked, onCheckedChange = null,
            colors = SwitchDefaults.colors(
                checkedTrackColor = carryAccent, checkedThumbColor = MaterialTheme.colorScheme.surface,
            ),
        )
    }
}

@Composable
private fun ActionRow(
    icon: Int, title: Int, value: String? = null, enabled: Boolean = true, onClick: () -> Unit,
) {
    SettingRow(icon, title, Modifier.clickable(enabled = enabled, role = Role.Button, onClick = onClick)) {
        if (value != null) Text(value, fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        if (enabled) Chevron()
    }
}

@Composable
private fun Chevron() {
    Icon(painterResource(R.drawable.ic_chevron_right), null, Modifier.size(17.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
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
        is AppUpdatePhase.Available -> stringResource(R.string.settings_update_available_badge, phase.manifest.versionName)
        is AppUpdatePhase.Verifying -> stringResource(R.string.update_install_verifying_title)
        AppUpdatePhase.Idle -> if (snapshot.checking) null else checkResult?.let { stringResource(it) }
    }
    if (!busy && status == null) {
        ActionRow(R.drawable.ic_update, R.string.hostlist_check_updates,
            stringResource(R.string.settings_version_label, BuildConfig.VERSION_NAME), onClick = onClick)
        return
    }
    val colors = MaterialTheme.colorScheme
    SettingRow(
        R.drawable.ic_update, R.string.hostlist_check_updates,
        Modifier.clickable(enabled = phase !is AppUpdatePhase.Idle || !busy, role = Role.Button, onClick = onClick),
        subtitle = status,
        iconColor = when (phase) {
            is AppUpdatePhase.ReadyToInstall -> colors.secondary
            is AppUpdatePhase.InstallFailed -> colors.error
            AppUpdatePhase.Idle -> colors.onSurface
            else -> carryAccent
        },
    ) {
        if (busy) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp, color = carryAccent)
        else Chevron()
    }
}

@Composable
private fun AboutSheet(onDismiss: () -> Unit, onOpenGithub: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    CarrySheet(onDismiss) { close ->
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp).padding(bottom = 28.dp),
            horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            SheetHeader(stringResource(R.string.settings_about_app), close)
            Image(painterResource(R.drawable.ic_dsh_logo_clean), null,
                Modifier.size(68.dp).background(Color.White, RoundedCornerShape(18.dp)).padding(5.dp))
            Text(stringResource(R.string.hostlist_tagline), textAlign = TextAlign.Center, color = colors.onSurfaceVariant, fontSize = 14.sp)
            Surface(color = colors.surfaceContainerHigh, shape = RoundedCornerShape(16.dp)) {
                Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
                    AboutValue(R.string.settings_about_version, stringResource(R.string.settings_version_label, BuildConfig.VERSION_NAME))
                    HorizontalDivider()
                    AboutValue(R.string.settings_about_engine, "GeckoView 150")
                    HorizontalDivider()
                    AboutValue(R.string.settings_about_license, "MIT")
                }
            }
            FilledTonalButton(
                onClick = onOpenGithub, modifier = Modifier.fillMaxWidth().heightIn(min = 52.dp),
                colors = ButtonDefaults.filledTonalButtonColors(containerColor = colors.primaryContainer, contentColor = colors.onPrimaryContainer),
                shape = RoundedCornerShape(16.dp),
            ) {
                Icon(painterResource(R.drawable.ic_github), null, Modifier.size(19.dp))
                Spacer(Modifier.width(9.dp))
                Text(stringResource(R.string.hostlist_github_repo), fontWeight = FontWeight.SemiBold)
            }
        }
    }
}

@Composable
private fun AboutValue(label: Int, value: String) {
    Row(Modifier.fillMaxWidth().heightIn(min = 50.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(stringResource(label), Modifier.weight(1f), color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 14.sp)
        Text(value, fontWeight = FontWeight.Medium, fontSize = 14.sp)
    }
}

internal fun formatCacheSize(bytes: Long): String {
    val safe = bytes.coerceAtLeast(0L)
    if (safe == 0L) return "0 MB"
    val mb = safe / (1024.0 * 1024.0)
    return if (mb < 0.1) "< 0.1 MB" else String.format(Locale.US, "%.1f MB", mb)
}
