package com.winlin926.dshcarry.ui

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.engine.BrowserEngineFactory
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRoute
import com.winlin926.dshcarry.model.HostRouteState
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.model.HostRouteView
import com.winlin926.dshcarry.model.RouteHealth
import com.winlin926.dshcarry.model.RouteProbe
import com.winlin926.dshcarry.model.effectiveRoutes
import com.winlin926.dshcarry.model.routeView
import com.winlin926.dshcarry.update.UpdateManifest
import java.net.URI
import java.util.Locale

private const val MINUTE_MS = 60_000L
private const val HOUR_MS = 60L * MINUTE_MS
private const val DAY_MS = 24L * HOUR_MS
private const val REPOSITORY_URL = "https://github.com/winlin926/dsh-carry"

/** Native rendering of the host-list prototype: every reachable route gets its own colored pill. */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
internal fun HostListRedesigned(
    hosts: List<HostRecord>,
    probeStates: Map<String, RouteProbe>,
    autoConnectLastHost: Boolean,
    backgroundKeepAlive: Boolean,
    batteryOptimizationIgnored: Boolean,
    updateState: UpdateUiState,
    showUpdateDialog: Boolean,
    isRefreshing: Boolean,
    versionName: String,
    openManualSignal: Int = 0,
    onRefresh: () -> Unit,
    onAutoConnectChange: (Boolean) -> Unit,
    onBackgroundKeepAliveChange: (Boolean) -> Unit,
    onBatteryOptimizationClick: () -> Unit,
    onScan: () -> Unit,
    onOpenHost: (HostRecord) -> Unit,
    onRename: (String, String) -> Boolean,
    onDelete: (String) -> Boolean,
    onOpenOrigin: (String) -> Unit,
    onOpenPairing: (String) -> Unit,
    onCheckUpdates: () -> Unit,
    onDismissUpdateDialog: () -> Unit,
    onRetryUpdateCheck: () -> Unit,
    onInstallUpdate: (UpdateManifest) -> Unit,
    onOpenReleases: () -> Unit,
) {
    val context = LocalContext.current
    var page by rememberSaveable { mutableStateOf("list") }
    var manualParentPage by rememberSaveable { mutableStateOf("list") }
    var drawerOpen by rememberSaveable { mutableStateOf(false) }
    var detailHostId by rememberSaveable { mutableStateOf<String?>(null) }
    var renameTarget by remember { mutableStateOf<HostRecord?>(null) }
    var deleteTarget by remember { mutableStateOf<HostRecord?>(null) }
    var showGuide by rememberSaveable { mutableStateOf(false) }
    val detailHost = hosts.firstOrNull { it.id == detailHostId }
    val views = hosts.associate { host -> host.id to host.routeView(probeStates) }
    val scrim = if (isSystemInDarkTheme()) Color(0x99000000) else Color(0x6B0F1115)

    BackHandler(enabled = page != "list") {
        page = if (page == "manual") manualParentPage else "list"
    }
    BackHandler(enabled = detailHostId != null) { detailHostId = null }
    BackHandler(enabled = drawerOpen) { drawerOpen = false }
    LaunchedEffect(openManualSignal) {
        if (openManualSignal > 0) {
            manualParentPage = "list"
            page = "manual"
        }
    }
    LaunchedEffect(hosts, detailHostId) {
        if (detailHostId != null && detailHost == null) detailHostId = null
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .systemBarsPadding(),
    ) {
        if (page == "manual") {
            ManualConnectScreen(
                onBack = { page = if (manualParentPage == "settings") "settings" else "list" },
                onOpenPairing = { url ->
                    page = "list"
                    onOpenPairing(url)
                },
                onOpenOrigin = { origin ->
                    page = "list"
                    onOpenOrigin(origin)
                },
            )
        } else {
            Column(modifier = Modifier.fillMaxSize()) {
                HostListTopBar(
                    hasHosts = hosts.isNotEmpty(),
                    onScan = onScan,
                    onMenu = { drawerOpen = true },
                )
                if (hosts.isEmpty()) {
                    Box(
                        modifier = Modifier.weight(1f).fillMaxWidth(),
                        contentAlignment = Alignment.Center,
                    ) {
                        EmptyHostListContent()
                    }
                    EmptyHostCtaDock(
                        onScan = onScan,
                        onManualEntry = {
                            manualParentPage = "list"
                            page = "manual"
                        },
                    )
                } else {
                    PullToRefreshBox(
                        isRefreshing = isRefreshing,
                        onRefresh = onRefresh,
                        modifier = Modifier.weight(1f).fillMaxWidth(),
                    ) {
                        LazyColumn(
                            modifier = Modifier.fillMaxSize(),
                            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 6.dp, bottom = 24.dp),
                            verticalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            items(hosts, key = { it.id }) { host ->
                                HostCardRedesigned(
                                    host = host,
                                    view = views[host.id] ?: host.routeView(probeStates),
                                    onClick = { onOpenHost(host) },
                                    onMore = {
                                        drawerOpen = false
                                        detailHostId = host.id
                                    },
                                )
                            }
                        }
                    }
                }
            }
        }

        if (drawerOpen) {
            Box(
                modifier = Modifier
                    .matchParentSize()
                    .background(scrim)
                    .clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null,
                        onClick = { drawerOpen = false },
                    ),
            )
            DrawerSheet(
                hosts = hosts,
                views = views,
                autoConnectLastHost = autoConnectLastHost,
                backgroundKeepAlive = backgroundKeepAlive,
                batteryOptimizationIgnored = batteryOptimizationIgnored,
                versionName = versionName,
                onAutoConnectChange = onAutoConnectChange,
                onBackgroundKeepAliveChange = onBackgroundKeepAliveChange,
                onBatteryOptimizationClick = onBatteryOptimizationClick,
                onGuide = {
                    drawerOpen = false
                    showGuide = true
                },
                onCheckUpdates = {
                    drawerOpen = false
                    onCheckUpdates()
                },
                onGithub = {
                    drawerOpen = false
                    openRepository(context)
                },
                modifier = Modifier.align(Alignment.BottomCenter),
            )
        }

        if (detailHost != null) {
            val host = detailHost
            val view = views[host.id] ?: host.routeView(probeStates)
            Box(
                modifier = Modifier
                    .matchParentSize()
                    .background(scrim)
                    .clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null,
                        onClick = { detailHostId = null },
                    ),
            )
            HostDetailSheet(
                host = host,
                view = view,
                probes = probeStates,
                onRename = { renameTarget = host },
                onDelete = { deleteTarget = host },
                modifier = Modifier.align(Alignment.BottomCenter),
            )
        }
    }

    renameTarget?.let { target ->
        RenameHostDialog(
            host = target,
            onDismiss = { renameTarget = null },
            onRename = onRename,
        )
    }

    deleteTarget?.let { target ->
        DeleteDialog(
            host = target,
            onDismiss = { deleteTarget = null },
            onConfirm = {
                val id = target.id
                deleteTarget = null
                onDelete(id)
                if (detailHostId == id) detailHostId = null
            },
        )
    }

    if (showGuide) {
        GuideDialog(onDismiss = { showGuide = false })
    }

    if (showUpdateDialog) {
        UpdateDialog(
            state = updateState,
            onDismiss = onDismissUpdateDialog,
            onRetryCheck = onRetryUpdateCheck,
            onInstall = onInstallUpdate,
            onOpenReleases = onOpenReleases,
        )
    }
}

@Composable
private fun HostListTopBar(hasHosts: Boolean, onScan: () -> Unit, onMenu: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = 20.dp, end = 6.dp, top = 8.dp, bottom = 4.dp)
            .heightIn(min = 52.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (hasHosts) {
            Text(
                stringResource(R.string.hostlist_title),
                fontSize = 22.sp,
                lineHeight = 28.sp,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.onBackground,
            )
        }
        Spacer(Modifier.weight(1f))
        if (hasHosts) {
            TopIconButton(R.drawable.ic_qr_scan, stringResource(R.string.hostlist_scan_action), onScan, 20.dp)
            Spacer(Modifier.width(2.dp))
        }
        TopIconButton(R.drawable.ic_menu, stringResource(R.string.hostlist_open_menu), onMenu, 22.dp)
    }
}

@Composable
private fun TopIconButton(iconRes: Int, label: String, onClick: () -> Unit, iconSize: Dp) {
    Box(
        modifier = Modifier
            .size(44.dp)
            .clip(CircleShape)
            .clickable(role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            painter = painterResource(iconRes),
            contentDescription = label,
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.size(iconSize),
        )
    }
}

@Composable
private fun EmptyHostListContent() {
    Column(
        modifier = Modifier.fillMaxWidth().padding(start = 22.dp, end = 22.dp, top = 4.dp, bottom = 20.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Surface(
            shape = RoundedCornerShape(22.dp),
            color = Color.White,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
            tonalElevation = 0.dp,
            shadowElevation = 8.dp,
            modifier = Modifier.size(76.dp),
        ) {
            Box(modifier = Modifier.padding(6.dp)) {
                Image(
                    painter = painterResource(R.drawable.ic_dsh_logo_clean),
                    contentDescription = stringResource(R.string.hostlist_logo_content_description),
                    modifier = Modifier.fillMaxSize().clip(RoundedCornerShape(16.dp)),
                )
            }
        }
        Spacer(Modifier.height(18.dp))
        Text(
            stringResource(R.string.app_name),
            fontSize = 25.sp,
            lineHeight = 32.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = (-0.5).sp,
            color = MaterialTheme.colorScheme.onBackground,
        )
        Spacer(Modifier.height(6.dp))
        Text(
            stringResource(R.string.hostlist_tagline),
            fontSize = 14.sp,
            lineHeight = 20.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(28.dp))
        Surface(
            shape = RoundedCornerShape(18.dp),
            color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
            tonalElevation = 0.dp,
            shadowElevation = 0.dp,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Box(modifier = Modifier.padding(start = 16.dp, end = 18.dp, top = 18.dp, bottom = 18.dp)) {
                GuideSteps()
            }
        }
    }
}

@Composable
private fun EmptyHostCtaDock(onScan: () -> Unit, onManualEntry: () -> Unit) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(start = 22.dp, end = 22.dp, top = 8.dp, bottom = 10.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Button(
            onClick = onScan,
            modifier = Modifier.fillMaxWidth().height(52.dp),
            shape = RoundedCornerShape(14.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = MaterialTheme.colorScheme.primary,
                contentColor = MaterialTheme.colorScheme.onPrimary,
            ),
            contentPadding = PaddingValues(horizontal = 20.dp),
            elevation = ButtonDefaults.buttonElevation(defaultElevation = 6.dp, pressedElevation = 2.dp),
        ) {
            Icon(painterResource(R.drawable.ic_qr_scan), contentDescription = null, modifier = Modifier.size(20.dp))
            Spacer(Modifier.width(9.dp))
            Text(stringResource(R.string.hostlist_scan_action), fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
        }
        TextButton(
            onClick = onManualEntry,
            colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurfaceVariant),
        ) {
            Text(stringResource(R.string.hostlist_manual_entry_button), fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold)
        }
    }
}

@Composable
private fun GuideSteps() {
    val emphasis = SpanStyle(fontWeight = FontWeight.SemiBold, color = MaterialTheme.colorScheme.onSurface)
    Column(modifier = Modifier.fillMaxWidth()) {
        GuideStepRow("1", stringResource(R.string.hostlist_guide_step_1), emphasis, showLine = true)
        GuideStepRow("2", stringResource(R.string.hostlist_guide_step_2), emphasis, showLine = true)
        GuideStepRow("3", stringResource(R.string.hostlist_guide_step_3), emphasis, showLine = false)
    }
}

@Composable
private fun GuideStepRow(number: String, raw: String, emphasis: SpanStyle, showLine: Boolean) {
    Row(modifier = Modifier.fillMaxWidth().height(IntrinsicSize.Min)) {
        Column(
            modifier = Modifier.width(23.dp).fillMaxHeight(),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Box(
                modifier = Modifier
                    .size(23.dp)
                    .clip(CircleShape)
                    .background(MaterialTheme.colorScheme.primaryContainer),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    number,
                    fontSize = 11.5.sp,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onPrimaryContainer,
                )
            }
            if (showLine) {
                Box(
                    modifier = Modifier
                        .padding(top = 3.dp)
                        .width(1.5.dp)
                        .weight(1f)
                        .background(MaterialTheme.colorScheme.outlineVariant),
                )
            }
        }
        Spacer(Modifier.width(12.dp))
        Text(
            text = richGuideText(raw, emphasis),
            modifier = Modifier.weight(1f).padding(bottom = if (showLine) 16.dp else 0.dp, top = 1.dp),
            fontSize = 13.sp,
            lineHeight = 22.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

private fun richGuideText(raw: String, emphasis: SpanStyle): AnnotatedString = buildAnnotatedString {
    var bold = false
    var index = 0
    while (index < raw.length) {
        when {
            raw.startsWith("<b>", index) -> {
                bold = true
                index += 3
            }
            raw.startsWith("</b>", index) -> {
                bold = false
                index += 4
            }
            else -> {
                val nextOpen = raw.indexOf("<b>", index).takeIf { it >= 0 } ?: raw.length
                val nextClose = raw.indexOf("</b>", index).takeIf { it >= 0 } ?: raw.length
                val end = minOf(nextOpen, nextClose)
                val chunk = raw.substring(index, end)
                if (bold) withStyle(emphasis) { append(chunk) } else append(chunk)
                index = end
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun HostCardRedesigned(
    host: HostRecord,
    view: HostRouteView,
    onClick: () -> Unit,
    onMore: () -> Unit,
) {
    val offline = view.overall == RouteHealth.OFFLINE
    val container = if (offline) {
        androidx.compose.ui.graphics.lerp(MaterialTheme.colorScheme.surface, MaterialTheme.colorScheme.background, 0.26f)
    } else {
        MaterialTheme.colorScheme.surface
    }
    val borderColor = if (offline) {
        MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.85f)
    } else {
        MaterialTheme.colorScheme.outlineVariant
    }
    val dim = if (offline) 0.56f else 1f
    Surface(
        onClick = onClick,
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        color = container,
        border = BorderStroke(1.dp, borderColor),
        tonalElevation = 0.dp,
        shadowElevation = 0.dp,
    ) {
        Column(modifier = Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 9.dp, bottom = 13.dp)) {
            Box(modifier = Modifier.fillMaxWidth().height(28.dp)) {
                Text(
                    host.name,
                    modifier = Modifier.align(Alignment.CenterStart).padding(end = 40.dp).alpha(dim),
                    fontSize = 16.sp,
                    lineHeight = 22.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurface,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Box(
                    modifier = Modifier
                        .align(Alignment.CenterEnd)
                        .size(32.dp)
                        .clip(CircleShape)
                        .clickable(role = Role.Button, onClick = onMore),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        painter = painterResource(R.drawable.ic_more_horiz),
                        contentDescription = stringResource(R.string.hostlist_card_menu_description, host.name),
                        tint = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.78f),
                        modifier = Modifier.size(22.dp),
                    )
                }
            }
            Text(
                displayHostAddress(view.activeOrigin),
                modifier = Modifier.padding(top = 0.dp).alpha(dim),
                fontSize = 12.sp,
                lineHeight = 16.sp,
                fontFamily = FontFamily.Monospace,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Row(
                modifier = Modifier.fillMaxWidth().padding(top = 11.dp).alpha(dim),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                FlowRow(
                    modifier = Modifier.weight(1f),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    RouteBadges(view)
                }
                Text(
                    relativeLastUsedText(host.lastUsedAt),
                    fontSize = 12.sp,
                    lineHeight = 16.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    maxLines = 1,
                    softWrap = false,
                )
            }
        }
    }
}

@Composable
private fun RouteBadges(view: HostRouteView) {
    when (view.overall) {
        RouteHealth.CHECKING -> {
            NeutralBadge(stringResource(R.string.hostlist_status_checking), dot = false)
            view.routes.forEach { state -> RouteTypeBadge(state.route.type) }
        }
        RouteHealth.OFFLINE -> {
            NeutralBadge(stringResource(R.string.hostlist_status_offline), dot = true)
            view.routes.forEach { state -> RouteTypeBadge(state.route.type) }
        }
        RouteHealth.UNKNOWN -> {
            NeutralBadge(stringResource(R.string.hostlist_status_unknown), dot = true)
            view.routes.forEach { state -> RouteTypeBadge(state.route.type) }
        }
        RouteHealth.ONLINE -> {
            val fastest = view.fastest
            view.routes.forEach { state ->
                val label = routeLabel(state.route.type)
                if (fastest != null && state.route.origin == fastest.route.origin) {
                    FastestBadge("$label ${state.latencyMs ?: 0L}ms")
                } else {
                    RouteTypeBadge(state.route.type)
                }
            }
        }
    }
}

@Composable
private fun routeLabel(type: HostRouteType): String = when (type) {
    HostRouteType.LAN -> stringResource(R.string.hostlist_badge_lan)
    HostRouteType.PUBLIC -> stringResource(R.string.hostlist_badge_public)
    HostRouteType.SELF_HOSTED -> stringResource(R.string.hostlist_badge_relay)
}

@Composable
private fun routeColors(type: HostRouteType): Pair<Color, Color> = when (type) {
    HostRouteType.LAN -> MaterialTheme.colorScheme.primaryContainer to MaterialTheme.colorScheme.onPrimaryContainer
    HostRouteType.PUBLIC -> MaterialTheme.colorScheme.tertiaryContainer to MaterialTheme.colorScheme.onTertiaryContainer
    HostRouteType.SELF_HOSTED -> dshSelfHostContainer() to dshOnSelfHostContainer()
}

@Composable
private fun RouteTypeBadge(type: HostRouteType) {
    val (container, content) = routeColors(type)
    PillBadge(text = routeLabel(type), container = container, content = content)
}

@Composable
private fun FastestBadge(text: String) {
    PillBadge(
        text = text,
        container = MaterialTheme.colorScheme.secondaryContainer,
        content = MaterialTheme.colorScheme.onSecondaryContainer,
        bold = true,
        dotColor = MaterialTheme.colorScheme.secondary,
        tabularNumbers = true,
    )
}

@Composable
private fun NeutralBadge(text: String, dot: Boolean) {
    PillBadge(
        text = text,
        container = MaterialTheme.colorScheme.surfaceVariant,
        content = MaterialTheme.colorScheme.onSurfaceVariant,
        dotColor = if (dot) MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.7f) else null,
    )
}

@Composable
private fun PillBadge(
    text: String,
    container: Color,
    content: Color,
    bold: Boolean = false,
    dotColor: Color? = null,
    tabularNumbers: Boolean = false,
) {
    Surface(shape = RoundedCornerShape(50), color = container, tonalElevation = 0.dp) {
        Row(
            modifier = Modifier.padding(horizontal = 9.dp, vertical = 3.5.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (dotColor != null) {
                Box(modifier = Modifier.size(6.dp).clip(CircleShape).background(dotColor))
                Spacer(Modifier.width(5.dp))
            }
            Text(
                text,
                fontSize = 11.sp,
                lineHeight = 14.sp,
                fontWeight = if (bold) FontWeight.SemiBold else FontWeight.Medium,
                color = content,
                maxLines = 1,
                style = TextStyle(fontFeatureSettings = if (tabularNumbers) "tnum" else null),
            )
        }
    }
}

@Composable
private fun relativeLastUsedText(timestamp: Long): String {
    if (timestamp <= 0L) return stringResource(R.string.hostlist_last_used_never)
    val elapsed = System.currentTimeMillis() - timestamp
    return when {
        elapsed < MINUTE_MS -> stringResource(R.string.hostlist_relative_just_now)
        elapsed < HOUR_MS -> {
            val minutes = (elapsed / MINUTE_MS).toInt().coerceAtLeast(1)
            pluralStringResource(R.plurals.hostlist_relative_minutes_ago, minutes, minutes)
        }
        elapsed < DAY_MS -> {
            val hours = (elapsed / HOUR_MS).toInt().coerceAtLeast(1)
            pluralStringResource(R.plurals.hostlist_relative_hours_ago, hours, hours)
        }
        else -> {
            val days = (elapsed / DAY_MS).toInt().coerceAtLeast(1)
            pluralStringResource(R.plurals.hostlist_relative_days_ago, days, days)
        }
    }
}

private fun displayHostAddress(origin: String): String {
    return try {
        val uri = URI(origin)
        val host = uri.host ?: return origin
        val port = uri.port
        if (port >= 0) "$host:$port" else host
    } catch (_: Exception) {
        origin
    }
}

@Composable
private fun DrawerSheet(
    hosts: List<HostRecord>,
    views: Map<String, HostRouteView>,
    autoConnectLastHost: Boolean,
    backgroundKeepAlive: Boolean,
    batteryOptimizationIgnored: Boolean,
    versionName: String,
    onAutoConnectChange: (Boolean) -> Unit,
    onBackgroundKeepAliveChange: (Boolean) -> Unit,
    onBatteryOptimizationClick: () -> Unit,
    onGuide: () -> Unit,
    onCheckUpdates: () -> Unit,
    onGithub: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val maxHeight = (LocalConfiguration.current.screenHeightDp * 0.82f).dp
    val onlineCount = views.values.count { it.overall == RouteHealth.ONLINE }
    val totalCount = hosts.size
    val statusText = if (totalCount > 0) {
        stringResource(R.string.hostlist_drawer_status, onlineCount, totalCount)
    } else {
        stringResource(R.string.hostlist_drawer_unpaired)
    }
    Column(
        modifier = modifier
            .fillMaxWidth()
            .heightIn(max = maxHeight)
            .clip(RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp))
            .background(MaterialTheme.colorScheme.background)
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = {},
            )
            .verticalScroll(rememberScrollState())
            .padding(start = 16.dp, end = 16.dp, top = 10.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Box(
            modifier = Modifier
                .align(Alignment.CenterHorizontally)
                .padding(bottom = 2.dp)
                .size(width = 36.dp, height = 4.dp)
                .clip(RoundedCornerShape(50))
                .background(MaterialTheme.colorScheme.outline),
        )
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Surface(
                shape = RoundedCornerShape(9.dp),
                color = Color.White,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                tonalElevation = 0.dp,
                modifier = Modifier.size(32.dp),
            ) {
                Box(modifier = Modifier.fillMaxSize().padding(2.dp)) {
                    Image(
                        painter = painterResource(R.drawable.ic_dsh_logo_clean),
                        contentDescription = stringResource(R.string.hostlist_logo_content_description),
                        modifier = Modifier.fillMaxSize(),
                    )
                }
            }
            Text(
                stringResource(R.string.app_name),
                fontSize = 16.sp,
                lineHeight = 22.sp,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.onBackground,
            )
            Spacer(Modifier.weight(1f))
            val online = onlineCount > 0
            Surface(
                shape = RoundedCornerShape(50),
                color = if (online) MaterialTheme.colorScheme.secondaryContainer else MaterialTheme.colorScheme.surfaceVariant,
                tonalElevation = 0.dp,
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (online) {
                        Box(modifier = Modifier.size(6.dp).clip(CircleShape).background(MaterialTheme.colorScheme.secondary))
                        Spacer(Modifier.width(5.dp))
                    }
                    Text(
                        statusText,
                        fontSize = 11.5.sp,
                        fontWeight = FontWeight.Medium,
                        color = if (online) MaterialTheme.colorScheme.onSecondaryContainer else MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }
        DrawerCard {
            DrawerSwitchRow(
                iconRes = R.drawable.ic_auto_connect,
                title = stringResource(R.string.hostlist_auto_connect_title),
                subtitle = stringResource(R.string.hostlist_auto_connect_sub),
                checked = autoConnectLastHost,
                onCheckedChange = onAutoConnectChange,
            )
            DrawerDivider()
            DrawerSwitchRow(
                iconRes = R.drawable.ic_link,
                title = stringResource(R.string.hostlist_background_keepalive_title),
                subtitle = stringResource(R.string.hostlist_background_keepalive_sub),
                checked = backgroundKeepAlive,
                onCheckedChange = onBackgroundKeepAliveChange,
            )
        }
        DrawerCard {
            DrawerActionRow(
                iconRes = R.drawable.ic_shield_alert,
                label = stringResource(R.string.hostlist_battery_optimization_title),
                subtitle = stringResource(
                    if (batteryOptimizationIgnored) {
                        R.string.hostlist_battery_optimization_allowed
                    } else {
                        R.string.hostlist_battery_optimization_restricted
                    },
                ),
                subtitleColor = if (batteryOptimizationIgnored) {
                    MaterialTheme.colorScheme.secondary
                } else {
                    MaterialTheme.colorScheme.onSurfaceVariant
                },
                onClick = onBatteryOptimizationClick,
            )
        }
        DrawerCard {
            DrawerActionRow(
                iconRes = R.drawable.ic_guide,
                label = stringResource(R.string.hostlist_pairing_guide),
                onClick = onGuide,
            )
            DrawerDivider()
            DrawerActionRow(
                iconRes = R.drawable.ic_update,
                label = stringResource(R.string.hostlist_check_updates),
                meta = stringResource(R.string.settings_version_label, versionName),
                onClick = onCheckUpdates,
            )
            DrawerDivider()
            DrawerActionRow(
                iconRes = R.drawable.ic_github,
                label = stringResource(R.string.hostlist_github_repo),
                meta = stringResource(R.string.hostlist_github_repo_meta),
                onClick = onGithub,
            )
        }
        Text(
            stringResource(R.string.hostlist_footer_engine, BrowserEngineFactory.ENGINE_LABEL),
            modifier = Modifier.fillMaxWidth().padding(top = 2.dp).alpha(0.75f),
            fontSize = 11.5.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )
    }
}

@Composable
private fun DrawerCard(content: @Composable () -> Unit) {
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = MaterialTheme.colorScheme.surface,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
        tonalElevation = 0.dp,
        shadowElevation = 0.dp,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.fillMaxWidth()) { content() }
    }
}

@Composable
private fun DrawerSwitchRow(
    iconRes: Int,
    title: String,
    subtitle: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 50.dp)
            .toggleable(value = checked, role = Role.Switch, onValueChange = onCheckedChange)
            .padding(horizontal = 14.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        DrawerIconBox(iconRes)
        Column(modifier = Modifier.weight(1f)) {
            Text(
                title,
                fontSize = 14.5.sp,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onSurface,
            )
            Text(
                subtitle,
                fontSize = 11.5.sp,
                lineHeight = 15.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Switch(checked = checked, onCheckedChange = null, colors = dshSwitchColors())
    }
}

@Composable
private fun DrawerIconBox(iconRes: Int, highlighted: Boolean = false) {
    Box(
        modifier = Modifier
            .size(28.dp)
            .clip(RoundedCornerShape(8.dp))
            .background(if (highlighted) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceVariant),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            painter = painterResource(iconRes),
            contentDescription = null,
            tint = if (highlighted) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.size(16.dp),
        )
    }
}

@Composable
private fun DrawerActionRow(
    iconRes: Int,
    label: String,
    meta: String? = null,
    subtitle: String? = null,
    subtitleColor: Color? = null,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 50.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 11.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        DrawerIconBox(iconRes)
        if (subtitle != null) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    label,
                    fontSize = 14.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                Text(
                    subtitle,
                    fontSize = 11.5.sp,
                    lineHeight = 15.sp,
                    color = subtitleColor ?: MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        } else {
            Text(
                label,
                modifier = Modifier.weight(1f),
                fontSize = 14.5.sp,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onSurface,
            )
        }
        if (meta != null) {
            Text(meta, fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Spacer(Modifier.width(4.dp))
        }
        Icon(
            painter = painterResource(R.drawable.ic_chevron_right),
            contentDescription = null,
            tint = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.size(16.dp),
        )
    }
}

@Composable
private fun DrawerDivider() {
    HorizontalDivider(
        modifier = Modifier.padding(start = 52.dp),
        thickness = 1.dp,
        color = MaterialTheme.colorScheme.outlineVariant,
    )
}

@Composable
private fun HostDetailSheet(
    host: HostRecord,
    view: HostRouteView,
    probes: Map<String, RouteProbe>,
    onRename: () -> Unit,
    onDelete: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val maxHeight = (LocalConfiguration.current.screenHeightDp * 0.82f).dp
    val fingerprint = host.fingerprint?.trim()?.takeIf { it.isNotEmpty() }?.take(8)?.uppercase(Locale.ROOT)
    val states = host.effectiveRoutes().map { route ->
        val probe = probes[route.origin] ?: RouteProbe()
        HostRouteState(route, probe.health, probe.latencyMs)
    }
    val fastest = view.fastest
    Column(
        modifier = modifier
            .fillMaxWidth()
            .heightIn(max = maxHeight)
            .clip(RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp))
            .background(MaterialTheme.colorScheme.background)
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = {},
            )
            .verticalScroll(rememberScrollState())
            .padding(start = 16.dp, end = 16.dp, top = 10.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Box(
            modifier = Modifier
                .align(Alignment.CenterHorizontally)
                .padding(bottom = 2.dp)
                .size(width = 36.dp, height = 4.dp)
                .clip(RoundedCornerShape(50))
                .background(MaterialTheme.colorScheme.outline),
        )
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 2.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text(
                host.name,
                modifier = Modifier.weight(1f),
                fontSize = 16.5.sp,
                lineHeight = 22.sp,
                fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onBackground,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Surface(
                onClick = onRename,
                shape = RoundedCornerShape(50),
                color = MaterialTheme.colorScheme.surface,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                tonalElevation = 0.dp,
            ) {
                Row(
                    modifier = Modifier.padding(horizontal = 11.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                ) {
                    Icon(
                        painter = painterResource(R.drawable.ic_edit),
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onSurface,
                        modifier = Modifier.size(14.dp),
                    )
                    Text(
                        stringResource(R.string.host_detail_rename),
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface,
                    )
                }
            }
        }
        DrawerCard {
            states.forEachIndexed { index, state ->
                if (index > 0) DetailDivider()
                val isFastest = fastest != null && state.route.origin == fastest.route.origin
                val label = routeLabel(state.route.type)
                val latencyText = when {
                    state.health == RouteHealth.ONLINE && state.latencyMs != null -> "${state.latencyMs} ms"
                    state.health == RouteHealth.CHECKING -> stringResource(R.string.hostlist_status_checking)
                    state.health == RouteHealth.UNKNOWN -> stringResource(R.string.hostlist_status_unknown)
                    else -> stringResource(R.string.hostlist_status_offline)
                }
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable(role = Role.Button) {
                            copyToClipboard(context, state.route.origin)
                            Toast.makeText(context, context.getString(R.string.host_detail_copied_toast), Toast.LENGTH_SHORT).show()
                        }
                        .padding(horizontal = 16.dp, vertical = 12.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        if (isFastest) {
                            FastestBadge(label + stringResource(R.string.host_route_fastest_suffix))
                        } else {
                            RouteTypeBadge(state.route.type)
                        }
                        Text(
                            latencyText,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium,
                            color = if (isFastest) MaterialTheme.colorScheme.secondary else MaterialTheme.colorScheme.onSurfaceVariant,
                            style = TextStyle(fontFeatureSettings = "tnum"),
                        )
                    }
                    Text(
                        state.route.origin,
                        fontSize = 12.5.sp,
                        fontFamily = FontFamily.Monospace,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            if (fingerprint != null) {
                DetailDivider()
                Row(
                    modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(horizontal = 16.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Text(
                        stringResource(R.string.host_detail_label_fingerprint),
                        fontSize = 14.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Text(
                        fingerprint,
                        modifier = Modifier.weight(1f),
                        fontSize = 12.5.sp,
                        fontFamily = FontFamily.Monospace,
                        fontWeight = FontWeight.Medium,
                        color = MaterialTheme.colorScheme.onSurface,
                        textAlign = TextAlign.End,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
        Surface(
            onClick = onDelete,
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(16.dp),
            color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
            tonalElevation = 0.dp,
        ) {
            Box(modifier = Modifier.fillMaxWidth().heightIn(min = 50.dp), contentAlignment = Alignment.Center) {
                Text(
                    stringResource(R.string.hostlist_delete_action),
                    fontSize = 15.5.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.error,
                )
            }
        }
    }
}

@Composable
private fun DetailDivider() {
    HorizontalDivider(
        modifier = Modifier.padding(start = 16.dp),
        thickness = 1.dp,
        color = MaterialTheme.colorScheme.outlineVariant,
    )
}

private fun copyToClipboard(context: Context, text: String) {
    try {
        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        clipboard?.setPrimaryClip(ClipData.newPlainText("host-origin", text))
    } catch (_: Exception) {
        // Clipboard access can be unavailable while the app is not in the foreground.
    }
}

@Composable
private fun RenameHostDialog(host: HostRecord, onDismiss: () -> Unit, onRename: (String, String) -> Boolean) {
    val context = LocalContext.current
    var draft by remember(host.id, host.name) { mutableStateOf(host.name) }
    val trimmed = draft.trim()
    val canSave = trimmed.isNotEmpty() && trimmed != host.name
    val save: () -> Unit = {
        if (canSave && onRename(host.id, trimmed)) {
            Toast.makeText(context, context.getString(R.string.host_detail_saved_toast), Toast.LENGTH_SHORT).show()
            onDismiss()
        }
    }
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Box(modifier = Modifier.fillMaxSize().padding(horizontal = 24.dp), contentAlignment = Alignment.Center) {
            Surface(
                shape = RoundedCornerShape(28.dp),
                color = MaterialTheme.colorScheme.surface,
                tonalElevation = 0.dp,
                shadowElevation = 24.dp,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Column(modifier = Modifier.fillMaxWidth().padding(24.dp)) {
                    Text(
                        stringResource(R.string.host_detail_rename_title),
                        fontSize = 20.sp,
                        lineHeight = 26.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = MaterialTheme.colorScheme.onSurface,
                    )
                    Spacer(Modifier.height(12.dp))
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = MaterialTheme.colorScheme.background,
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                        tonalElevation = 0.dp,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        BasicTextField(
                            value = draft,
                            onValueChange = { draft = it },
                            singleLine = true,
                            textStyle = MaterialTheme.typography.bodyLarge.copy(
                                fontSize = 15.5.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = MaterialTheme.colorScheme.onSurface,
                            ),
                            cursorBrush = SolidColor(MaterialTheme.colorScheme.primary),
                            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                            keyboardActions = KeyboardActions(onDone = { save() }),
                            modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 14.dp),
                            decorationBox = { innerTextField ->
                                Box {
                                    if (draft.isEmpty()) {
                                        Text(
                                            stringResource(R.string.host_detail_rename_placeholder),
                                            fontSize = 15.5.sp,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                        )
                                    }
                                    innerTextField()
                                }
                            },
                        )
                    }
                    Spacer(Modifier.height(18.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.End,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        TextButton(
                            onClick = onDismiss,
                            colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurfaceVariant),
                        ) { Text(stringResource(R.string.action_cancel), fontSize = 14.sp, fontWeight = FontWeight.SemiBold) }
                        Spacer(Modifier.width(8.dp))
                        TextButton(
                            onClick = save,
                            enabled = canSave,
                            colors = ButtonDefaults.textButtonColors(
                                contentColor = MaterialTheme.colorScheme.onPrimaryContainer,
                                disabledContentColor = MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.38f),
                            ),
                        ) { Text(stringResource(R.string.action_save), fontSize = 14.sp, fontWeight = FontWeight.SemiBold) }
                    }
                }
            }
        }
    }
}

@Composable
private fun GuideDialog(onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = MaterialTheme.colorScheme.surface,
        tonalElevation = 0.dp,
        title = { Text(stringResource(R.string.hostlist_pairing_guide), fontWeight = FontWeight.SemiBold) },
        text = {
            Box(modifier = Modifier.fillMaxWidth().padding(top = 4.dp)) { GuideSteps() }
        },
        confirmButton = {
            TextButton(
                onClick = onDismiss,
                colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onPrimaryContainer),
            ) { Text(stringResource(R.string.action_ok)) }
        },
    )
}

private fun openRepository(context: Context) {
    try {
        context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(REPOSITORY_URL)))
    } catch (_: ActivityNotFoundException) {
        Toast.makeText(context, context.getString(R.string.toast_no_browser), Toast.LENGTH_SHORT).show()
    } catch (_: Exception) {
        Toast.makeText(context, context.getString(R.string.toast_no_browser), Toast.LENGTH_SHORT).show()
    }
}
