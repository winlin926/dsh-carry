package com.winlin926.dshcarry.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.winlin926.dshcarry.BuildConfig
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.data.AppThemeMode
import com.winlin926.dshcarry.engine.BrowserEngineFactory
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRouteState
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.model.RouteHealth
import com.winlin926.dshcarry.model.RouteProbe
import com.winlin926.dshcarry.model.effectiveRoutes
import com.winlin926.dshcarry.model.routeView
import com.winlin926.dshcarry.update.AppUpdatePhase
import com.winlin926.dshcarry.update.AppUpdateSnapshot
import com.winlin926.dshcarry.update.InstallMethod
import com.winlin926.dshcarry.update.UpdateManifest
import java.net.URI
import java.util.Locale

private enum class ActiveSettingsSheet { NONE, ROUTES, APPEARANCE, ABOUT }

@Composable
internal fun SettingsScreen(
    fromSession: Boolean,
    hosts: List<HostRecord>,
    currentHost: HostRecord?,
    activeOrigin: String?,
    probeStates: Map<String, RouteProbe>,
    probingRoutes: Boolean,
    autoConnectLastHost: Boolean,
    backgroundKeepAlive: Boolean,
    batteryOptimizationIgnored: Boolean,
    themeMode: AppThemeMode,
    cacheBytes: Long?,
    clearingCache: Boolean,
    updateSnapshot: AppUpdateSnapshot,
    showUpdateSheet: Boolean,
    onBack: () -> Unit,
    onSwitchHost: () -> Unit,
    onReprobeRoutes: () -> Unit,
    onSelectRoute: (String?) -> Unit,
    onAutoConnectChange: (Boolean) -> Unit,
    onBackgroundKeepAliveChange: (Boolean) -> Unit,
    onBatteryOptimizationClick: () -> Unit,
    onThemeModeChange: (AppThemeMode) -> Unit,
    onClearCache: () -> Unit,
    onCheckUpdates: () -> Unit,
    onDismissUpdateSheet: () -> Unit,
    onStartOrInstallUpdate: (UpdateManifest, InstallMethod?) -> Unit,
    onMoveUpdateToBackground: () -> Unit,
    onCancelUpdateDownload: () -> Unit,
    onSkipUpdateVersion: (UpdateManifest) -> Unit,
    onOpenReleases: () -> Unit,
    onOpenGithub: () -> Unit,
) {
    var activeSheet by rememberSaveable { mutableStateOf(ActiveSettingsSheet.NONE) }
    var showGuide by rememberSaveable { mutableStateOf(false) }
    var showClearCacheConfirm by rememberSaveable { mutableStateOf(false) }
    var pendingRouteSwitch by remember { mutableStateOf<Pair<String?, String>?>(null) }

    val isDark = rememberAppDarkTheme()
    val scrim = if (isDark) Color(0x99000000) else Color(0x5C0F1115)

    BackHandler(enabled = true) {
        when {
            showUpdateSheet -> {
                if (updateSnapshot.phase is AppUpdatePhase.Downloading) {
                    onMoveUpdateToBackground()
                }
                onDismissUpdateSheet()
            }
            activeSheet != ActiveSettingsSheet.NONE -> activeSheet = ActiveSettingsSheet.NONE
            else -> onBack()
        }
    }

    val currentRoutes = remember(currentHost, probeStates) {
        currentHost?.routeView(probeStates)?.routes.orEmpty()
    }
    val hasMultiRoutes = (fromSession || hosts.size == 1) && currentHost != null && currentHost.effectiveRoutes().size >= 2
    val onlineHostCount = remember(hosts, probeStates) {
        hosts.count { it.routeView(probeStates).overall == RouteHealth.ONLINE }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .systemBarsPadding(),
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            SettingsTopHeader(onBack = onBack)

            Column(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 28.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp),
            ) {
                if (hosts.isNotEmpty()) {
                    SettingsHostCard(
                        fromSession = fromSession,
                        hostCount = hosts.size,
                        onlineCount = onlineHostCount,
                        currentHost = currentHost,
                        activeOrigin = activeOrigin,
                        routes = currentRoutes,
                        hasMultiRoutes = hasMultiRoutes,
                        onSwitchHost = onSwitchHost,
                        onOpenRoutes = { activeSheet = ActiveSettingsSheet.ROUTES },
                    )
                }

                // Section 1: Connection & Alerts
                SettingsSection(
                    title = stringResource(R.string.settings_section_connection_alerts),
                    footer = stringResource(R.string.settings_footer_connection_alerts),
                ) {
                    SettingsSwitchRow(
                        iconRes = R.drawable.ic_auto_connect,
                        title = stringResource(R.string.settings_auto_connect),
                        checked = autoConnectLastHost,
                        onCheckedChange = onAutoConnectChange,
                    )
                    SettingsRowDivider()
                    SettingsSwitchRow(
                        iconRes = R.drawable.ic_bell,
                        title = stringResource(R.string.settings_background_alerts),
                        checked = backgroundKeepAlive,
                        onCheckedChange = onBackgroundKeepAliveChange,
                    )
                    SettingsRowDivider()
                    SettingsActionRow(
                        iconRes = R.drawable.ic_shield_alert,
                        title = stringResource(R.string.settings_battery_optimization),
                        badgeText = stringResource(
                            if (batteryOptimizationIgnored) {
                                R.string.settings_battery_allowed
                            } else {
                                R.string.settings_battery_restricted
                            },
                        ),
                        badgeContainer = if (batteryOptimizationIgnored) {
                            MaterialTheme.colorScheme.secondaryContainer
                        } else {
                            MaterialTheme.colorScheme.primaryContainer
                        },
                        badgeContent = if (batteryOptimizationIgnored) {
                            MaterialTheme.colorScheme.onSecondaryContainer
                        } else {
                            MaterialTheme.colorScheme.onPrimaryContainer
                        },
                        onClick = onBatteryOptimizationClick,
                    )
                }

                // Section 2: General
                SettingsSection(
                    title = stringResource(R.string.settings_section_general),
                    footer = stringResource(R.string.settings_footer_general),
                ) {
                    SettingsActionRow(
                        iconRes = R.drawable.ic_palette,
                        title = stringResource(R.string.settings_appearance),
                        valueText = appearanceLabel(themeMode),
                        onClick = { activeSheet = ActiveSettingsSheet.APPEARANCE },
                    )
                    SettingsRowDivider()
                    val cacheLabel = when {
                        clearingCache -> stringResource(R.string.settings_cache_clearing)
                        cacheBytes == null -> stringResource(R.string.settings_cache_calculating)
                        else -> formatCacheSize(cacheBytes)
                    }
                    SettingsActionRow(
                        iconRes = R.drawable.ic_trash,
                        title = stringResource(R.string.settings_web_cache),
                        valueText = cacheLabel,
                        valueMonospace = cacheBytes != null && !clearingCache,
                        enabled = !clearingCache,
                        onClick = { showClearCacheConfirm = true },
                    )
                }

                // Section 3: Help & About (no noisy footer below)
                SettingsSection(
                    title = stringResource(R.string.settings_section_help_about),
                ) {
                    SettingsActionRow(
                        iconRes = R.drawable.ic_guide,
                        title = stringResource(R.string.hostlist_pairing_guide),
                        onClick = { showGuide = true },
                    )
                    SettingsRowDivider()
                    val phase = updateSnapshot.phase
                    val availableManifest = updateSnapshot.activeManifest
                    val rowLoading = updateSnapshot.checking || phase is AppUpdatePhase.Verifying
                    val (badgeText, badgeContainer, badgeContent) = when (phase) {
                        is AppUpdatePhase.Downloading -> Triple(
                            stringResource(R.string.update_settings_downloading_badge, phase.percent),
                            MaterialTheme.colorScheme.primaryContainer,
                            MaterialTheme.colorScheme.onPrimaryContainer,
                        )
                        is AppUpdatePhase.ReadyToInstall -> Triple(
                            stringResource(R.string.update_settings_ready_badge),
                            MaterialTheme.colorScheme.secondaryContainer,
                            MaterialTheme.colorScheme.onSecondaryContainer,
                        )
                        else -> if (availableManifest != null && !rowLoading) {
                            Triple(
                                stringResource(R.string.settings_update_available_badge, availableManifest.versionName),
                                MaterialTheme.colorScheme.primaryContainer,
                                MaterialTheme.colorScheme.onPrimaryContainer,
                            )
                        } else {
                            Triple(null, MaterialTheme.colorScheme.surfaceVariant, MaterialTheme.colorScheme.onSurfaceVariant)
                        }
                    }
                    SettingsActionRow(
                        iconRes = R.drawable.ic_update,
                        title = stringResource(R.string.hostlist_check_updates),
                        valueText = if (!rowLoading && badgeText == null) {
                            stringResource(R.string.settings_version_label, BuildConfig.VERSION_NAME)
                        } else null,
                        valueMonospace = !rowLoading && badgeText == null,
                        badgeText = if (rowLoading) null else badgeText,
                        badgeContainer = badgeContainer,
                        badgeContent = badgeContent,
                        loading = rowLoading,
                        onClick = onCheckUpdates,
                    )
                    SettingsRowDivider()
                    SettingsActionRow(
                        iconRes = R.drawable.ic_info,
                        title = stringResource(R.string.settings_about_app),
                        onClick = { activeSheet = ActiveSettingsSheet.ABOUT },
                    )
                }
            }
        }

        // Scrim & Bottom Sheets
        if (activeSheet != ActiveSettingsSheet.NONE) {
            Box(
                modifier = Modifier
                    .matchParentSize()
                    .background(scrim)
                    .clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null,
                        onClick = { activeSheet = ActiveSettingsSheet.NONE },
                    ),
            )
            when (activeSheet) {
                ActiveSettingsSheet.ROUTES -> {
                    RoutePickerSheet(
                        preferredOrigin = currentHost?.preferredRouteOrigin,
                        routes = currentRoutes,
                        probing = probingRoutes,
                        onReprobe = onReprobeRoutes,
                        onPick = { chosenOrigin, displayName ->
                            activeSheet = ActiveSettingsSheet.NONE
                            val resolvedTarget = if (chosenOrigin == null) {
                                currentHost?.copy(preferredRouteOrigin = null)?.routeView(probeStates)?.activeOrigin
                            } else {
                                chosenOrigin
                            }
                            if (fromSession && resolvedTarget != null && activeOrigin != null && resolvedTarget != activeOrigin) {
                                pendingRouteSwitch = chosenOrigin to displayName
                            } else {
                                onSelectRoute(chosenOrigin)
                            }
                        },
                        modifier = Modifier.align(Alignment.BottomCenter),
                    )
                }
                ActiveSettingsSheet.APPEARANCE -> {
                    AppearanceSheet(
                        selected = themeMode,
                        onSelect = { next ->
                            activeSheet = ActiveSettingsSheet.NONE
                            onThemeModeChange(next)
                        },
                        modifier = Modifier.align(Alignment.BottomCenter),
                    )
                }
                ActiveSettingsSheet.ABOUT -> {
                    AboutSheet(
                        onOpenGithub = {
                            activeSheet = ActiveSettingsSheet.NONE
                            onOpenGithub()
                        },
                        onClose = { activeSheet = ActiveSettingsSheet.NONE },
                        modifier = Modifier.align(Alignment.BottomCenter),
                    )
                }
                ActiveSettingsSheet.NONE -> Unit
            }
        }
    }

    if (showGuide) {
        GuideDialog(onDismiss = { showGuide = false })
    }

    if (showClearCacheConfirm) {
        val formatted = formatCacheSize(cacheBytes ?: 0L)
        AlertDialog(
            onDismissRequest = { showClearCacheConfirm = false },
            containerColor = MaterialTheme.colorScheme.surface,
            tonalElevation = 0.dp,
            title = {
                Text(
                    stringResource(R.string.settings_clear_cache_title),
                    fontWeight = FontWeight.SemiBold,
                )
            },
            text = {
                Text(
                    stringResource(R.string.settings_clear_cache_message, formatted),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    lineHeight = 20.sp,
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        showClearCacheConfirm = false
                        onClearCache()
                    },
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error),
                ) { Text(stringResource(R.string.settings_clear_cache_confirm), fontWeight = FontWeight.SemiBold) }
            },
            dismissButton = {
                TextButton(
                    onClick = { showClearCacheConfirm = false },
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurfaceVariant),
                ) { Text(stringResource(R.string.action_cancel)) }
            },
        )
    }

    pendingRouteSwitch?.let { (chosenOrigin, label) ->
        AlertDialog(
            onDismissRequest = { pendingRouteSwitch = null },
            containerColor = MaterialTheme.colorScheme.surface,
            tonalElevation = 0.dp,
            title = {
                Text(
                    stringResource(R.string.settings_switch_route_title, label),
                    fontWeight = FontWeight.SemiBold,
                )
            },
            text = {
                Text(
                    stringResource(R.string.settings_switch_route_message),
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    lineHeight = 20.sp,
                )
            },
            confirmButton = {
                TextButton(
                    onClick = {
                        pendingRouteSwitch = null
                        onSelectRoute(chosenOrigin)
                    },
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onPrimaryContainer),
                ) { Text(stringResource(R.string.public_entry_action), fontWeight = FontWeight.SemiBold) }
            },
            dismissButton = {
                TextButton(
                    onClick = { pendingRouteSwitch = null },
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurfaceVariant),
                ) { Text(stringResource(R.string.action_cancel)) }
            },
        )
    }

    if (showUpdateSheet) {
        AppUpdateBottomSheet(
            phase = updateSnapshot.phase,
            onDismiss = onDismissUpdateSheet,
            onStartOrInstall = onStartOrInstallUpdate,
            onMoveToBackground = onMoveUpdateToBackground,
            onCancelDownload = onCancelUpdateDownload,
            onSkipVersion = onSkipUpdateVersion,
            onOpenReleases = onOpenReleases,
        )
    }
}

@Composable
private fun SettingsTopHeader(onBack: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 12.dp),
    ) {
        Surface(
            onClick = onBack,
            shape = CircleShape,
            color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
            tonalElevation = 0.dp,
            shadowElevation = 2.dp,
            modifier = Modifier.size(40.dp),
        ) {
            Box(contentAlignment = Alignment.Center) {
                Icon(
                    painter = painterResource(R.drawable.ic_arrow_back),
                    contentDescription = stringResource(R.string.action_back),
                    tint = MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.size(19.dp),
                )
            }
        }
        Spacer(Modifier.height(14.dp))
        Text(
            stringResource(R.string.action_settings),
            fontSize = 28.sp,
            lineHeight = 34.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = (-0.5).sp,
            color = MaterialTheme.colorScheme.onBackground,
            modifier = Modifier.padding(horizontal = 4.dp),
        )
    }
}

@Composable
private fun SettingsHostCard(
    fromSession: Boolean,
    hostCount: Int,
    onlineCount: Int,
    currentHost: HostRecord?,
    activeOrigin: String?,
    routes: List<HostRouteState>,
    hasMultiRoutes: Boolean,
    onSwitchHost: () -> Unit,
    onOpenRoutes: () -> Unit,
) {
    val activeState = routes.firstOrNull { it.route.origin == activeOrigin }
        ?: routes.firstOrNull { it.health == RouteHealth.ONLINE }
        ?: routes.firstOrNull()
    val online = if (fromSession) {
        activeState?.health == RouteHealth.ONLINE || activeState == null
    } else {
        onlineCount > 0
    }

    val titleText = if (fromSession && currentHost != null) {
        currentHost.name
    } else {
        stringResource(R.string.hostlist_title)
    }
    val subText = if (fromSession && currentHost != null) {
        val typeLabel = activeState?.let { settingsRouteLabel(it.route.type) }
            ?: settingsRouteLabel(HostRouteType.forHost(currentHost.kind, currentHost.origin))
        val latency = activeState?.latencyMs
        if (latency != null) "$typeLabel · ${latency} ms" else typeLabel
    } else {
        stringResource(R.string.settings_hosts_summary, hostCount, onlineCount)
    }

    Surface(
        shape = RoundedCornerShape(18.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
        tonalElevation = 0.dp,
        shadowElevation = 0.dp,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.fillMaxWidth()) {
            val rowMod = if (fromSession) {
                Modifier
                    .fillMaxWidth()
                    .clickable(role = Role.Button, onClick = onSwitchHost)
            } else {
                Modifier.fillMaxWidth()
            }
            Row(
                modifier = rowMod.padding(horizontal = 16.dp, vertical = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Box(
                    modifier = Modifier
                        .size(40.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(
                            if (online) MaterialTheme.colorScheme.secondaryContainer
                            else MaterialTheme.colorScheme.surfaceVariant,
                        ),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        painter = painterResource(R.drawable.ic_computer),
                        contentDescription = null,
                        tint = if (online) {
                            MaterialTheme.colorScheme.onSecondaryContainer
                        } else {
                            MaterialTheme.colorScheme.onSurfaceVariant
                        },
                        modifier = Modifier.size(20.dp),
                    )
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        titleText,
                        fontSize = 15.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Spacer(Modifier.height(2.dp))
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Box(
                            modifier = Modifier
                                .size(6.dp)
                                .clip(CircleShape)
                                .background(
                                    if (online) MaterialTheme.colorScheme.secondary
                                    else MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.55f),
                                ),
                        )
                        Text(
                            subText,
                            fontSize = 12.5.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            style = TextStyle(fontFeatureSettings = "tnum"),
                        )
                    }
                }
                if (fromSession) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(2.dp),
                    ) {
                        Text(
                            stringResource(R.string.update_switch_host_action),
                            fontSize = 12.5.sp,
                            fontWeight = FontWeight.Medium,
                            color = MaterialTheme.colorScheme.onPrimaryContainer,
                        )
                        Icon(
                            painter = painterResource(R.drawable.ic_chevron_right),
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.onPrimaryContainer,
                            modifier = Modifier.size(15.dp),
                        )
                    }
                }
            }

            if (hasMultiRoutes && currentHost != null) {
                HorizontalDivider(
                    modifier = Modifier.padding(horizontal = 16.dp),
                    thickness = 1.dp,
                    color = MaterialTheme.colorScheme.outlineVariant,
                )
                val preferred = currentHost.preferredRouteOrigin
                val activeLabel = activeState?.let { settingsRouteLabel(it.route.type) } ?: ""
                val routeSummary = if (preferred == null) {
                    val detail = activeState?.latencyMs?.let { "$activeLabel ${it} ms" } ?: activeLabel
                    if (detail.isNotBlank()) {
                        stringResource(R.string.settings_route_auto_with_detail, detail)
                    } else {
                        stringResource(R.string.settings_route_auto)
                    }
                } else {
                    val matched = routes.firstOrNull { it.route.origin == preferred }
                    val label = matched?.let { settingsRouteLabel(it.route.type) } ?: activeLabel
                    val latency = matched?.latencyMs
                    if (latency != null) "$label · ${latency} ms" else label
                }
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .clickable(role = Role.Button, onClick = onOpenRoutes)
                        .padding(horizontal = 16.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        stringResource(R.string.settings_connection_route),
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Medium,
                        color = MaterialTheme.colorScheme.onSurface,
                    )
                    Spacer(Modifier.weight(1f))
                    Text(
                        routeSummary,
                        fontSize = 13.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        style = TextStyle(fontFeatureSettings = "tnum"),
                    )
                    Icon(
                        painter = painterResource(R.drawable.ic_chevron_right),
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f),
                        modifier = Modifier.size(15.dp),
                    )
                }
            }
        }
    }
}

@Composable
private fun SettingsSection(
    title: String,
    footer: String? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            title,
            fontSize = 12.5.sp,
            fontWeight = FontWeight.Medium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(horizontal = 8.dp),
        )
        Surface(
            shape = RoundedCornerShape(18.dp),
            color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
            tonalElevation = 0.dp,
            shadowElevation = 0.dp,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(modifier = Modifier.fillMaxWidth(), content = content)
        }
        if (footer != null) {
            Text(
                footer,
                fontSize = 11.5.sp,
                lineHeight = 16.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.78f),
                modifier = Modifier.padding(horizontal = 8.dp),
            )
        }
    }
}

@Composable
private fun SettingsRowIcon(iconRes: Int) {
    Box(
        modifier = Modifier
            .size(32.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(MaterialTheme.colorScheme.surfaceVariant),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            painter = painterResource(iconRes),
            contentDescription = null,
            tint = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.size(16.dp),
        )
    }
}

@Composable
private fun SettingsRowDivider() {
    HorizontalDivider(
        modifier = Modifier.padding(start = 58.dp),
        thickness = 1.dp,
        color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.75f),
    )
}

@Composable
private fun SettingsSwitchRow(
    iconRes: Int,
    title: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 54.dp)
            .toggleable(value = checked, role = Role.Switch, onValueChange = onCheckedChange)
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        SettingsRowIcon(iconRes)
        Text(
            title,
            modifier = Modifier.weight(1f),
            fontSize = 15.sp,
            fontWeight = FontWeight.Medium,
            color = MaterialTheme.colorScheme.onSurface,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Switch(checked = checked, onCheckedChange = null, colors = dshSwitchColors())
    }
}

@Composable
private fun SettingsActionRow(
    iconRes: Int,
    title: String,
    valueText: String? = null,
    valueMonospace: Boolean = false,
    badgeText: String? = null,
    badgeContainer: Color = MaterialTheme.colorScheme.surfaceVariant,
    badgeContent: Color = MaterialTheme.colorScheme.onSurfaceVariant,
    loading: Boolean = false,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 54.dp)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        SettingsRowIcon(iconRes)
        Text(
            title,
            modifier = Modifier.weight(1f),
            fontSize = 15.sp,
            fontWeight = FontWeight.Medium,
            color = MaterialTheme.colorScheme.onSurface,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        if (loading) {
            CircularProgressIndicator(
                modifier = Modifier.size(16.dp),
                strokeWidth = 2.dp,
                color = MaterialTheme.colorScheme.primary,
            )
        } else if (badgeText != null) {
            Surface(shape = RoundedCornerShape(50), color = badgeContainer, tonalElevation = 0.dp) {
                Text(
                    badgeText,
                    fontSize = 11.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = badgeContent,
                    modifier = Modifier.padding(horizontal = 9.dp, vertical = 3.dp),
                )
            }
        } else if (valueText != null) {
            Text(
                valueText,
                fontSize = 13.sp,
                fontFamily = if (valueMonospace) FontFamily.Monospace else FontFamily.Default,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
            )
        }
        if (!loading) {
            Icon(
                painter = painterResource(R.drawable.ic_chevron_right),
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f),
                modifier = Modifier.size(16.dp),
            )
        }
    }
}

@Composable
private fun SettingsSheetContainer(
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    Surface(
        shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
        tonalElevation = 0.dp,
        shadowElevation = 16.dp,
        modifier = modifier
            .fillMaxWidth()
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = {},
            ),
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(start = 18.dp, end = 18.dp, top = 12.dp, bottom = 22.dp),
        ) {
            Box(
                modifier = Modifier
                    .align(Alignment.CenterHorizontally)
                    .size(width = 36.dp, height = 4.dp)
                    .clip(RoundedCornerShape(50))
                    .background(MaterialTheme.colorScheme.outline),
            )
            Spacer(Modifier.height(14.dp))
            content()
        }
    }
}

@Composable
private fun RoutePickerSheet(
    preferredOrigin: String?,
    routes: List<HostRouteState>,
    probing: Boolean,
    onReprobe: () -> Unit,
    onPick: (String?, String) -> Unit,
    modifier: Modifier = Modifier,
) {
    SettingsSheetContainer(modifier = modifier) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(
                stringResource(R.string.settings_connection_route),
                fontSize = 17.sp,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onSurface,
            )
            Surface(
                onClick = { if (!probing) onReprobe() },
                shape = RoundedCornerShape(10.dp),
                color = MaterialTheme.colorScheme.surfaceVariant,
                tonalElevation = 0.dp,
            ) {
                Text(
                    stringResource(if (probing) R.string.hostlist_status_checking else R.string.settings_route_reprobe),
                    fontSize = 12.5.sp,
                    fontWeight = FontWeight.Medium,
                    color = MaterialTheme.colorScheme.onSurface,
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp),
                )
            }
        }
        Spacer(Modifier.height(14.dp))
        Surface(
            shape = RoundedCornerShape(16.dp),
            color = MaterialTheme.colorScheme.background,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
            tonalElevation = 0.dp,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(modifier = Modifier.fillMaxWidth()) {
                val autoName = stringResource(R.string.settings_route_auto)
                RouteSheetOption(
                    title = autoName,
                    subtitle = stringResource(R.string.settings_route_auto_desc),
                    badgeText = stringResource(R.string.settings_route_recommended),
                    rightText = null,
                    selected = preferredOrigin == null,
                    onClick = { onPick(null, autoName) },
                )
                routes.forEach { state ->
                    HorizontalDivider(
                        modifier = Modifier.padding(horizontal = 14.dp),
                        thickness = 1.dp,
                        color = MaterialTheme.colorScheme.outlineVariant,
                    )
                    val label = settingsRouteLabel(state.route.type)
                    val latency = when (state.health) {
                        RouteHealth.ONLINE -> "${state.latencyMs ?: 0L} ms"
                        RouteHealth.CHECKING -> stringResource(R.string.hostlist_status_checking)
                        RouteHealth.OFFLINE -> stringResource(R.string.hostlist_status_offline)
                        RouteHealth.UNKNOWN -> stringResource(R.string.hostlist_status_unknown)
                    }
                    RouteSheetOption(
                        title = label,
                        subtitle = displayCompactAddress(state.route.origin),
                        badgeText = null,
                        rightText = latency,
                        rightPositive = state.health == RouteHealth.ONLINE,
                        selected = preferredOrigin == state.route.origin,
                        onClick = { onPick(state.route.origin, label) },
                    )
                }
            }
        }
        Spacer(Modifier.height(10.dp))
        Text(
            stringResource(R.string.settings_route_sheet_hint),
            fontSize = 11.5.sp,
            lineHeight = 16.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.8f),
            modifier = Modifier.padding(horizontal = 4.dp),
        )
    }
}

@Composable
private fun RouteSheetOption(
    title: String,
    subtitle: String,
    badgeText: String?,
    rightText: String?,
    rightPositive: Boolean = false,
    selected: Boolean,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .clickable(role = Role.RadioButton, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    title,
                    fontSize = 14.5.sp,
                    fontWeight = FontWeight.Medium,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                if (badgeText != null) {
                    Surface(
                        shape = RoundedCornerShape(6.dp),
                        color = MaterialTheme.colorScheme.secondaryContainer,
                        tonalElevation = 0.dp,
                    ) {
                        Text(
                            badgeText,
                            fontSize = 10.5.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onSecondaryContainer,
                            modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp),
                        )
                    }
                }
            }
            Text(
                subtitle,
                fontSize = 12.sp,
                fontFamily = if (badgeText == null) FontFamily.Monospace else FontFamily.Default,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (rightText != null) {
            Text(
                rightText,
                fontSize = 12.5.sp,
                fontFamily = FontFamily.Monospace,
                color = if (rightPositive) MaterialTheme.colorScheme.secondary else MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Box(modifier = Modifier.size(20.dp), contentAlignment = Alignment.Center) {
            if (selected) {
                Icon(
                    painter = painterResource(R.drawable.ic_check),
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.secondary,
                    modifier = Modifier.size(18.dp),
                )
            }
        }
    }
}

@Composable
private fun AppearanceSheet(
    selected: AppThemeMode,
    onSelect: (AppThemeMode) -> Unit,
    modifier: Modifier = Modifier,
) {
    SettingsSheetContainer(modifier = modifier) {
        Text(
            stringResource(R.string.settings_appearance),
            fontSize = 17.sp,
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.padding(horizontal = 4.dp),
        )
        Spacer(Modifier.height(14.dp))
        Surface(
            shape = RoundedCornerShape(16.dp),
            color = MaterialTheme.colorScheme.background,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
            tonalElevation = 0.dp,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(modifier = Modifier.fillMaxWidth()) {
                val options = listOf(AppThemeMode.SYSTEM, AppThemeMode.LIGHT, AppThemeMode.DARK)
                options.forEachIndexed { index, option ->
                    if (index > 0) {
                        HorizontalDivider(
                            modifier = Modifier.padding(horizontal = 14.dp),
                            thickness = 1.dp,
                            color = MaterialTheme.colorScheme.outlineVariant,
                        )
                    }
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(min = 52.dp)
                            .clickable(role = Role.RadioButton, onClick = { onSelect(option) })
                            .padding(horizontal = 16.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            appearanceLabel(option),
                            modifier = Modifier.weight(1f),
                            fontSize = 15.sp,
                            fontWeight = if (option == selected) FontWeight.SemiBold else FontWeight.Medium,
                            color = MaterialTheme.colorScheme.onSurface,
                        )
                        if (option == selected) {
                            Icon(
                                painter = painterResource(R.drawable.ic_check),
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.secondary,
                                modifier = Modifier.size(18.dp),
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun AboutSheet(
    onOpenGithub: () -> Unit,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
) {
    SettingsSheetContainer(modifier = modifier) {
        Column(
            modifier = Modifier.fillMaxWidth(),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Surface(
                shape = RoundedCornerShape(16.dp),
                color = Color.White,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                tonalElevation = 0.dp,
                modifier = Modifier.size(56.dp),
            ) {
                Box(modifier = Modifier.fillMaxSize().padding(4.dp)) {
                    Image(
                        painter = painterResource(R.drawable.ic_dsh_logo_clean),
                        contentDescription = stringResource(R.string.hostlist_logo_content_description),
                        modifier = Modifier.fillMaxSize().clip(RoundedCornerShape(12.dp)),
                    )
                }
            }
            Spacer(Modifier.height(10.dp))
            Text(
                stringResource(R.string.app_name),
                fontSize = 18.sp,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.onSurface,
            )
            Spacer(Modifier.height(3.dp))
            Text(
                stringResource(R.string.hostlist_tagline),
                fontSize = 12.5.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
            )
        }
        Spacer(Modifier.height(16.dp))
        Surface(
            shape = RoundedCornerShape(16.dp),
            color = MaterialTheme.colorScheme.background,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
            tonalElevation = 0.dp,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(modifier = Modifier.fillMaxWidth()) {
                AboutInfoRow(
                    label = stringResource(R.string.settings_about_version),
                    value = stringResource(R.string.settings_version_label, BuildConfig.VERSION_NAME),
                    mono = true,
                )
                HorizontalDivider(
                    modifier = Modifier.padding(horizontal = 14.dp),
                    thickness = 1.dp,
                    color = MaterialTheme.colorScheme.outlineVariant,
                )
                AboutInfoRow(
                    label = stringResource(R.string.settings_about_engine),
                    value = BrowserEngineFactory.ENGINE_LABEL,
                    mono = true,
                )
                HorizontalDivider(
                    modifier = Modifier.padding(horizontal = 14.dp),
                    thickness = 1.dp,
                    color = MaterialTheme.colorScheme.outlineVariant,
                )
                AboutInfoRow(
                    label = stringResource(R.string.settings_about_license),
                    value = "MIT",
                )
            }
        }
        Spacer(Modifier.height(16.dp))
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Button(
                onClick = onOpenGithub,
                modifier = Modifier.weight(1f).height(46.dp),
                shape = RoundedCornerShape(12.dp),
                colors = ButtonDefaults.buttonColors(
                    containerColor = MaterialTheme.colorScheme.inverseSurface,
                    contentColor = MaterialTheme.colorScheme.inverseOnSurface,
                ),
                contentPadding = PaddingValues(horizontal = 14.dp),
            ) {
                Text(stringResource(R.string.hostlist_github_repo), fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            }
            OutlinedButton(
                onClick = onClose,
                modifier = Modifier.height(46.dp),
                shape = RoundedCornerShape(12.dp),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.onSurface),
                contentPadding = PaddingValues(horizontal = 18.dp),
            ) {
                Text(stringResource(R.string.action_close), fontSize = 14.sp, fontWeight = FontWeight.Medium)
            }
        }
    }
}

@Composable
private fun AboutInfoRow(label: String, value: String, mono: Boolean = false) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Text(label, fontSize = 13.5.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(
            value,
            fontSize = 13.5.sp,
            fontWeight = FontWeight.Medium,
            fontFamily = if (mono) FontFamily.Monospace else FontFamily.Default,
            color = MaterialTheme.colorScheme.onSurface,
        )
    }
}

@Composable
private fun appearanceLabel(mode: AppThemeMode): String = when (mode) {
    AppThemeMode.SYSTEM -> stringResource(R.string.settings_appearance_system)
    AppThemeMode.LIGHT -> stringResource(R.string.settings_appearance_light)
    AppThemeMode.DARK -> stringResource(R.string.settings_appearance_dark)
}

@Composable
private fun settingsRouteLabel(type: HostRouteType): String = when (type) {
    HostRouteType.LAN -> stringResource(R.string.hostlist_badge_lan)
    HostRouteType.PUBLIC -> stringResource(R.string.hostlist_badge_public)
    HostRouteType.SELF_HOSTED -> stringResource(R.string.hostlist_badge_relay)
}

internal fun formatCacheSize(bytes: Long): String {
    val safe = bytes.coerceAtLeast(0L)
    if (safe == 0L) return "0 MB"
    val mb = safe / (1024.0 * 1024.0)
    return if (mb < 0.1) "< 0.1 MB" else String.format(Locale.US, "%.1f MB", mb)
}

private fun displayCompactAddress(origin: String): String = try {
    val uri = URI(origin)
    val host = uri.host ?: origin
    val port = uri.port
    if (port >= 0) "$host:$port" else host
} catch (_: Exception) {
    origin
}
