package com.winlin926.dshcarry.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.model.ConnectionMode
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRouteView
import com.winlin926.dshcarry.model.RouteProbe
import com.winlin926.dshcarry.model.routeView
import com.winlin926.dshcarry.net.HostUrlPolicy
import com.winlin926.dshcarry.update.AppUpdatePhase
import com.winlin926.dshcarry.update.AppUpdateSnapshot
import com.winlin926.dshcarry.update.InstallMethod
import com.winlin926.dshcarry.update.UpdateManifest

private enum class AddEntry { CHOOSE, MANUAL }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun DeviceScreen(
    hosts: List<HostRecord>,
    currentId: String?,
    grid: Boolean,
    onToggleLayout: () -> Unit,
    probeStates: Map<String, RouteProbe>,
    updateSnapshot: AppUpdateSnapshot,
    showUpdateSheet: Boolean,
    isRefreshing: Boolean,
    openManualSignal: Int,
    onRefresh: () -> Unit,
    onOpenSettings: () -> Unit,
    onScan: () -> Unit,
    onOpenHost: (HostRecord, HostRouteView) -> Unit,
    onRename: (String, String) -> Boolean,
    onSelectMode: (String, ConnectionMode) -> Unit,
    onDelete: (String) -> Boolean,
    onOpenOrigin: (String) -> Unit,
    onOpenPairing: (HostUrlPolicy.PairingUrl) -> Unit,
    onOpenUpdateSheet: () -> Unit,
    onDismissUpdateSheet: () -> Unit,
    onStartOrInstallUpdate: (UpdateManifest, InstallMethod?) -> Unit,
    onMoveUpdateToBackground: () -> Unit,
    onCancelUpdateDownload: () -> Unit,
    onSkipUpdateVersion: (UpdateManifest) -> Unit,
    onOpenReleases: () -> Unit,
    onRootBack: () -> Unit,
) {
    val picking = currentId != null
    val scroll = rememberLazyGridState()
    var add by rememberSaveable(openManualSignal) {
        mutableStateOf(if (openManualSignal > 0) AddEntry.MANUAL else null)
    }
    var selected by rememberSaveable { mutableStateOf<String?>(null) }
    val detail = hosts.firstOrNull { it.id == selected }
    val phase = updateSnapshot.phase
    val updating = showUpdateSheet && phase !is AppUpdatePhase.Idle
    val content: @Composable () -> Unit = {
        Column(Modifier.fillMaxSize()) {
            Row(
                Modifier.fillMaxWidth().heightIn(min = if (picking) 58.dp else 76.dp)
                    .padding(start = 20.dp, end = 8.dp, bottom = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    stringResource(if (picking) R.string.update_switch_host_action else R.string.hostlist_title),
                    Modifier.weight(1f), fontSize = if (picking) 21.sp else 24.sp, fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onBackground,
                )
                IconButton(onClick = onOpenSettings) {
                    Icon(painterResource(R.drawable.ic_settings), stringResource(R.string.action_settings),
                        Modifier.size(21.dp), tint = MaterialTheme.colorScheme.onBackground)
                }
            }
            if (!updating && (phase is AppUpdatePhase.Downloading || phase is AppUpdatePhase.Verifying ||
                    phase is AppUpdatePhase.ReadyToInstall || (phase is AppUpdatePhase.Available && phase.cancelled))) {
                UpdateStatusBanner(
                    phase = phase, onOpenSheet = onOpenUpdateSheet,
                    onInstallReady = { onStartOrInstallUpdate(it, null) },
                    modifier = Modifier.padding(start = 16.dp, end = 16.dp, bottom = 8.dp),
                )
            }
            PullToRefreshBox(isRefreshing, onRefresh, Modifier.weight(1f).fillMaxWidth()) {
                DeviceBrowser(
                    hosts, currentId, probeStates, scroll, grid, onToggleLayout, onOpenHost,
                    onDetails = { selected = it }, onAdd = { add = AddEntry.CHOOSE },
                )
            }
        }
    }

    BackHandler {
        if (updating) {
            if (phase is AppUpdatePhase.Downloading) onMoveUpdateToBackground()
            onDismissUpdateSheet()
        } else onRootBack()
    }
    if (!picking) {
        val colors = MaterialTheme.colorScheme
        Box(
            Modifier.fillMaxSize().background(colors.background).background(pageTint).systemBarsPadding(),
        ) { content() }
    }
    if (updating) {
        AppUpdateBottomSheet(
            phase, onDismissUpdateSheet, onStartOrInstallUpdate, onMoveUpdateToBackground,
            onCancelUpdateDownload, onSkipUpdateVersion, onOpenReleases,
        )
    } else if (picking || add != null || detail != null) {
        val switching = picking && add == null && detail == null
        val dismiss = {
            when {
                add != null -> add = null
                detail != null -> selected = null
                else -> onRootBack()
            }
        }
        key(switching) {
            CarrySheet(
                onDismiss = dismiss,
                // Let the address field handle Back before closing the sheet and losing its text.
                dismissOnBackPress = add == null,
                containerColor = if (switching) MaterialTheme.colorScheme.background else MaterialTheme.colorScheme.surface,
            ) { close ->
                when {
                    add != null -> AddDeviceSheet(
                        focusAddress = add == AddEntry.MANUAL,
                        onDismiss = close,
                        onScan = { add = null; onScan() },
                        onOpenPairing = { add = null; onOpenPairing(it) },
                        onOpenOrigin = { add = null; onOpenOrigin(it) },
                    )
                    detail != null -> DeviceDetails(
                        detail, detail.routeView(probeStates), close, onRename,
                        onSelectMode = { onSelectMode(detail.id, it) },
                        onDelete = { if (onDelete(detail.id)) selected = null },
                    )
                    else -> {
                        val height = when (hosts.size) { 0, 1, 2 -> 460; 3, 4 -> 606; else -> 644 }
                        Box(Modifier.height(height.dp)) { content() }
                    }
                }
            }
        }
    }
}

@Composable
private fun DeviceBrowser(
    hosts: List<HostRecord>,
    currentId: String?,
    probes: Map<String, RouteProbe>,
    scroll: LazyGridState,
    grid: Boolean,
    onToggle: () -> Unit,
    onOpen: (HostRecord, HostRouteView) -> Unit,
    onDetails: (String) -> Unit,
    onAdd: () -> Unit,
) {
    // HostStore already orders by recency. A session can pick from a different, still active host.
    val primary = remember(hosts, currentId) { hosts.firstOrNull { it.id == currentId } ?: hosts.firstOrNull() }
    val others = remember(hosts, primary) { hosts.filterNot { it == primary } }
    val counts = remember(hosts) { hosts.groupingBy { it.name }.eachCount() }
    val padding = if (LocalConfiguration.current.screenWidthDp < 350) 12.dp else 16.dp
    val heading: @Composable () -> Unit = {
        if (primary != null) {
            val view = remember(primary, probes) { primary.routeView(probes) }
            FeaturedDevice(
                primary, view, primary.id == currentId, currentId != null, counts.getValue(primary.name) > 1,
                onOpen = { onOpen(primary, view) }, onDetails = { onDetails(primary.id) },
            )
        }
        Row(
            Modifier.fillMaxWidth().heightIn(min = 60.dp).padding(start = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                stringResource(if (primary == null) R.string.device_first else R.string.device_others),
                Modifier.weight(1f), fontSize = 17.sp, fontWeight = FontWeight.SemiBold,
                color = MaterialTheme.colorScheme.onBackground,
            )
            IconButton(onClick = onToggle) {
                Icon(
                    painterResource(if (grid) R.drawable.ic_device_list else R.drawable.ic_device_grid),
                    stringResource(if (grid) R.string.device_list else R.string.device_grid),
                    Modifier.size(21.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
    BoxWithConstraints(Modifier.fillMaxSize().padding(horizontal = padding)) {
        // Keep the primary device and add button reachable even in a short landscape window.
        val short = maxHeight < 430.dp * LocalDensity.current.fontScale
        Column(Modifier.fillMaxSize()) {
            if (!short) heading()
            val background = MaterialTheme.colorScheme.background
            val edges = when {
                short -> Modifier
                grid -> Modifier.drawWithCache {
                    val top = Brush.verticalGradient(listOf(background, Color.Transparent), endY = 16.dp.toPx())
                    val bottom = Brush.verticalGradient(listOf(Color.Transparent, background), startY = size.height - 28.dp.toPx())
                    onDrawWithContent {
                        drawContent()
                        if (scroll.canScrollBackward) drawRect(top)
                        if (scroll.canScrollForward) drawRect(bottom)
                    }
                }
                else -> Modifier.clip(RoundedCornerShape(19.dp))
            }
            LazyVerticalGrid(
                columns = GridCells.Fixed(if (grid) 2 else 1), state = scroll,
                modifier = Modifier.weight(1f).fillMaxWidth().padding(bottom = 10.dp).then(edges),
                horizontalArrangement = Arrangement.spacedBy(if (grid) 12.dp else 0.dp),
                verticalArrangement = Arrangement.spacedBy(if (grid) 12.dp else 0.dp),
            ) {
                if (short) item(span = { GridItemSpan(maxLineSpan) }) { Column { heading() } }
                itemsIndexed(others, key = { _, host -> host.id }) { index, host ->
                    val view = remember(host, probes) { host.routeView(probes) }
                    OtherDevice(
                        host, view, grid, counts.getValue(host.name) > 1, index == 0, index == others.lastIndex,
                        Modifier.animateItem(), onOpen = { onOpen(host, view) }, onDetails = { onDetails(host.id) },
                    )
                }
                if (grid) {
                    item { AddDeviceTile(onAdd, Modifier.animateItem()) }
                } else {
                    if (others.isEmpty()) item {
                        Box(Modifier.fillMaxWidth().padding(vertical = 28.dp), contentAlignment = Alignment.Center) {
                            Text(
                                stringResource(if (primary == null) R.string.device_first_hint else R.string.device_none),
                                color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 14.sp,
                            )
                        }
                    }
                    if (short) item { Box(Modifier.fillMaxWidth().padding(vertical = 12.dp), Alignment.Center) { AddDeviceButton(onAdd) } }
                }
            }
            if (!grid && !short) Box(Modifier.fillMaxWidth().padding(top = 4.dp, bottom = 18.dp), Alignment.Center) {
                AddDeviceButton(onAdd)
            }
        }
    }
}
