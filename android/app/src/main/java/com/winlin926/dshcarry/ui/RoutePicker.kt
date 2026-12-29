package com.winlin926.dshcarry.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.model.ConnectionMode
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRouteState
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.model.RouteHealth
import com.winlin926.dshcarry.model.RouteProbe
import com.winlin926.dshcarry.model.routeView

@Composable
internal fun SessionRouteDialog(
    host: HostRecord,
    activeOrigin: String,
    directActive: Boolean,
    probes: RouteProbes,
    onReprobe: () -> Unit,
    onDismiss: () -> Unit,
    onPick: (ConnectionMode) -> Unit,
) {
    DshOverlayTheme {
        RoutePickerSheet(
            mode = host.mode,
            routes = host.routeView(probes.entries).routes,
            activeOrigin = activeOrigin.takeUnless { directActive },
            directActive = directActive,
            direct = probes.direct,
            probing = probes.checking,
            onReprobe = onReprobe,
            onDismiss = onDismiss,
            onPick = onPick,
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun RoutePickerSheet(
    mode: ConnectionMode,
    activeOrigin: String?,
    directActive: Boolean,
    direct: RouteProbe?,
    routes: List<HostRouteState>,
    probing: Boolean,
    onReprobe: () -> Unit,
    onDismiss: () -> Unit,
    onPick: (ConnectionMode) -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = MaterialTheme.colorScheme.surface,
        shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp),
    ) {
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 18.dp)) {
            Text(
                stringResource(R.string.settings_connection_route),
                modifier = Modifier.padding(start = 6.dp, bottom = 16.dp),
                fontSize = 20.sp,
                fontWeight = FontWeight.SemiBold,
            )
            ConnectionOptions(mode, onPick)
            Spacer(Modifier.height(12.dp))
            Row(
                modifier = Modifier.fillMaxWidth().padding(start = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    stringResource(R.string.route_latency),
                    Modifier.weight(1f),
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                TextButton(onClick = onReprobe, enabled = !probing) {
                    if (probing) {
                        CircularProgressIndicator(
                            modifier = Modifier.padding(end = 8.dp).size(14.dp),
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            strokeWidth = 1.5.dp,
                        )
                    }
                    Text(
                        stringResource(if (probing) R.string.hostlist_status_checking else R.string.settings_route_reprobe),
                        color = if (probing) MaterialTheme.colorScheme.onSurfaceVariant
                            else MaterialTheme.colorScheme.onPrimaryContainer,
                    )
                }
            }
            Column(
                Modifier.fillMaxWidth()
                    .background(MaterialTheme.colorScheme.surfaceContainer, RoundedCornerShape(16.dp))
                    .padding(horizontal = 16.dp, vertical = 6.dp),
            ) {
                if (direct != null || directActive) {
                    RouteReading(stringResource(R.string.connection_direct), directActive, direct?.health, direct?.latencyMs)
                }
                if (routes.isEmpty()) Text(stringResource(R.string.connection_unavailable))
                // A faster result must not move a row or change which route is marked active.
                val counts = routes.groupingBy { it.route.type }.eachCount()
                routes.sortedWith(compareBy({ it.route.type }, { it.route.origin })).forEach { state ->
                    val route = state.route
                    val name = routeLabel(route.type)
                    val label = if (counts.getValue(route.type) > 1) "$name · ${route.origin.substringAfter("://")}" else name
                    RouteReading(label, route.origin == activeOrigin, state.health, state.latencyMs)
                }
            }
            Spacer(Modifier.height(22.dp))
        }
    }
}

@Composable
private fun RouteReading(label: String, active: Boolean, health: RouteHealth?, ms: Long?) {
    val colors = MaterialTheme.colorScheme
    Row(
        Modifier.fillMaxWidth().heightIn(min = 44.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(
            Modifier.weight(1f),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                label, Modifier.weight(1f, fill = false), fontSize = 15.sp,
                maxLines = 2, overflow = TextOverflow.Ellipsis,
            )
            if (active) {
                val online = health == RouteHealth.ONLINE
                Text(
                    stringResource(R.string.connection_active),
                    modifier = Modifier.background(
                        if (online) colors.secondaryContainer else colors.surfaceContainerHighest, RoundedCornerShape(50),
                    ).padding(horizontal = 8.dp, vertical = 2.dp),
                    color = if (online) colors.onSecondaryContainer else colors.onSurfaceVariant,
                    fontSize = 12.sp, lineHeight = 16.sp, fontWeight = FontWeight.Medium,
                )
            }
        }
        RouteStatus(health, ms)
    }
}

@Composable
internal fun RouteStatus(health: RouteHealth?, ms: Long?) {
    if (health == RouteHealth.ONLINE && ms != null) {
        LatencyText(ms)
    } else {
        val status = when (health) {
            RouteHealth.CHECKING -> R.string.hostlist_status_checking
            RouteHealth.OFFLINE -> R.string.hostlist_status_offline
            else -> R.string.hostlist_status_unknown
        }
        Text(stringResource(status), fontSize = 14.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
internal fun LatencyText(ms: Long) {
    val colors = MaterialTheme.colorScheme
    // Match latencyTone() in the mobile panel.
    val tone = when {
        ms < 100 -> colors.secondary
        ms <= 300 -> if (rememberAppDarkTheme()) Color(0xFFE4AE75) else Color(0xFFA75D19)
        else -> colors.error
    }
    Text(
        buildAnnotatedString {
            withStyle(SpanStyle(color = tone, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)) {
                append(ms.toString())
            }
            append(" ms")
        },
        fontSize = 13.sp, color = colors.onSurfaceVariant, style = TextStyle(fontFeatureSettings = "tnum"),
    )
}

@Composable
internal fun connectionModeLabel(mode: ConnectionMode) = stringResource(
    when (mode) {
        ConnectionMode.AUTO -> R.string.settings_route_auto
        ConnectionMode.LAN_ONLY -> R.string.connection_lan_only
        ConnectionMode.PUBLIC_ONLY -> R.string.connection_public_only
    },
)

@Composable
private fun ConnectionOptions(selected: ConnectionMode, onPick: (ConnectionMode) -> Unit) {
    val colors = MaterialTheme.colorScheme
    Column(Modifier.selectableGroup(), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        ConnectionMode.entries.forEach { mode ->
            val checked = selected == mode
            val hint = when (mode) {
                ConnectionMode.AUTO -> R.string.route_auto_hint
                ConnectionMode.LAN_ONLY -> R.string.route_lan_hint
                ConnectionMode.PUBLIC_ONLY -> R.string.route_public_hint
            }
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(16.dp))
                    .background(if (checked) colors.primaryContainer else Color.Transparent)
                    .selectable(checked, role = Role.RadioButton) { onPick(mode) }
                    .padding(horizontal = 16.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(connectionModeLabel(mode), fontSize = 16.sp, fontWeight = FontWeight.SemiBold,
                        color = if (checked) colors.onPrimaryContainer else colors.onSurface)
                    Text(stringResource(hint), fontSize = 13.sp, lineHeight = 18.sp,
                        color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                RadioButton(selected = checked, onClick = null)
            }
        }
    }
}

@Composable
internal fun routeLabel(type: HostRouteType): String = when (type) {
    HostRouteType.LAN -> stringResource(R.string.hostlist_badge_lan)
    HostRouteType.PUBLIC -> stringResource(R.string.hostlist_badge_public)
    HostRouteType.SELF_HOSTED -> stringResource(R.string.hostlist_badge_relay)
}
