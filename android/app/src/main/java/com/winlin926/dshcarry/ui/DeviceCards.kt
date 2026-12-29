package com.winlin926.dshcarry.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRouteView
import com.winlin926.dshcarry.model.RouteHealth

@Composable
private fun relativeTime(time: Long): String {
    if (time <= 0) return stringResource(R.string.hostlist_last_used_never)
    val minutes = ((System.currentTimeMillis() - time) / 60_000).toInt()
    val (key, count) = when {
        minutes < 1 -> return stringResource(R.string.hostlist_relative_just_now)
        minutes < 60 -> R.plurals.hostlist_relative_minutes_ago to minutes
        minutes < 1440 -> R.plurals.hostlist_relative_hours_ago to minutes / 60
        else -> R.plurals.hostlist_relative_days_ago to minutes / 1440
    }
    return pluralStringResource(key, count, count)
}

@Composable
private fun routeSummary(view: HostRouteView) = when (view.overall) {
    RouteHealth.ONLINE -> routeLabel(view.fastest!!.route.type)
    RouteHealth.CHECKING -> stringResource(R.string.hostlist_status_checking)
    RouteHealth.UNKNOWN -> stringResource(R.string.hostlist_status_unknown)
    RouteHealth.OFFLINE -> stringResource(R.string.hostlist_status_offline)
}

@Composable
private fun StatusDot(health: RouteHealth, modifier: Modifier = Modifier, badge: Boolean = false) {
    val colors = MaterialTheme.colorScheme
    val color = when (health) {
        RouteHealth.ONLINE -> colors.secondary
        RouteHealth.CHECKING -> colors.primary
        else -> colors.onSurfaceVariant.copy(alpha = .65f)
    }
    val halo = if (badge) colors.surface else color.copy(alpha = .12f)
    Box(modifier.size(13.dp).background(halo, CircleShape).padding(if (badge) 2.dp else 3.dp)
        .background(color, CircleShape))
}

@Composable
internal fun FeaturedDevice(
    host: HostRecord, view: HostRouteView, current: Boolean, centered: Boolean, duplicate: Boolean,
    onOpen: () -> Unit, onDetails: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val narrow = LocalConfiguration.current.screenWidthDp < 350
    val wallpaper = rememberWallpaper(host.id)
    val tint = wallpaper.tone.color
    Surface(
        shape = RoundedCornerShape(20.dp), border = BorderStroke(1.dp, colors.outlineVariant),
        color = colors.surface, shadowElevation = 1.dp,
    ) {
        Column {
            val header = Modifier.fillMaxWidth().clipToBounds()
                .clickable(role = Role.Button, onClickLabel = stringResource(
                    if (current) R.string.preview_action_back_to_session else R.string.device_open,
                ), onClick = onOpen)
            if (centered) {
                Column(
                    header.background(Brush.verticalGradient(
                        0f to tint.copy(.04f), .35f to tint.copy(.08f), .83f to Color.Transparent,
                    )).padding(start = 18.dp, end = 18.dp, top = 16.dp, bottom = 22.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    DeviceTag(host, current, Modifier.align(Alignment.Start))
                    DeviceIllustration(wallpaper, view.overall, Modifier.widthIn(max = 332.dp).fillMaxWidth(), centered = true)
                    DeviceSummary(host, view, centered = true, duplicate = false)
                }
            } else {
                Row(
                    header.background(Brush.horizontalGradient(listOf(Color.Transparent, tint.copy(.13f))))
                        .heightIn(min = when { current -> 112.dp; narrow -> 122.dp; else -> 136.dp })
                        .padding(horizontal = if (narrow) 14.dp else 20.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(2f).padding(end = 6.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        DeviceTag(host, current)
                        DeviceSummary(host, view, centered = false, duplicate = duplicate)
                    }
                    DeviceIllustration(wallpaper, view.overall, Modifier.weight(1f, fill = false).widthIn(max = 132.dp))
                }
            }
            HorizontalDivider(color = colors.outlineVariant)
            Row(
                Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onDetails)
                    .heightIn(min = if (centered) 56.dp else 52.dp).padding(horizontal = if (narrow) 12.dp else 18.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(9.dp),
            ) {
                Icon(painterResource(R.drawable.ic_device_details), null, Modifier.size(18.dp), tint = carryAccent)
                Text(stringResource(R.string.device_details), Modifier.weight(1f),
                    fontWeight = FontWeight.SemiBold, fontSize = if (centered) 15.sp else 14.sp)
                Text(connectionModeLabel(host.mode), fontSize = 13.sp, color = colors.onSurfaceVariant)
                Icon(painterResource(R.drawable.ic_chevron_right), null, Modifier.size(16.dp), tint = colors.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun DeviceTag(host: HostRecord, current: Boolean, modifier: Modifier = Modifier) {
    val colors = MaterialTheme.colorScheme
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        if (current) {
            Icon(painterResource(R.drawable.ic_check), null,
                Modifier.size(15.dp).background(carryAccent, CircleShape).padding(2.dp), tint = colors.surface)
            Text(stringResource(R.string.device_current), fontSize = 13.sp, color = carryAccent, fontWeight = FontWeight.SemiBold)
        } else {
            Icon(painterResource(R.drawable.ic_device_clock), null, Modifier.size(15.dp), tint = colors.onSurfaceVariant)
            val age = relativeTime(host.lastUsedAt)
            Text(if (host.lastUsedAt > 0) stringResource(R.string.device_used, age) else age,
                fontSize = 13.sp, color = colors.onSurfaceVariant)
        }
    }
}

@Composable
private fun DeviceSummary(host: HostRecord, view: HostRouteView, centered: Boolean, duplicate: Boolean) {
    val narrow = LocalConfiguration.current.screenWidthDp < 350
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val size = when {
        centered && narrow -> 20.sp
        centered -> 22.sp
        narrow -> 18.sp
        else -> 21.sp
    }
    Text(host.name, fontSize = size, lineHeight = 28.sp, fontWeight = FontWeight.Bold,
        textAlign = if (centered) TextAlign.Center else TextAlign.Start,
        maxLines = 2, overflow = TextOverflow.Ellipsis)
    if (duplicate) OriginHint(host)
    Row(
        Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp, if (centered) Alignment.CenterHorizontally else Alignment.Start),
    ) {
        StatusDot(view.overall)
        Text(routeSummary(view), Modifier.weight(1f, fill = false), color = muted, fontSize = if (centered) 14.sp else 13.sp)
        view.fastest?.latencyMs?.let {
            Text("·", color = muted)
            LatencyText(it)
        }
    }
}

@Composable
internal fun OriginHint(host: HostRecord) {
    Text(host.origin.substringAfter("://"), color = MaterialTheme.colorScheme.onSurfaceVariant,
        fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
}

@Composable
internal fun OtherDevice(
    host: HostRecord, view: HostRouteView, grid: Boolean, duplicate: Boolean,
    first: Boolean, last: Boolean, modifier: Modifier, onOpen: () -> Unit, onDetails: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val top = if (grid || first) 19.dp else 0.dp
    val bottom = if (grid || last) 19.dp else 0.dp
    val ms = view.fastest?.latencyMs
    val narrow = LocalConfiguration.current.screenWidthDp < 350
    val pad = if (narrow) 12.dp else 16.dp
    Surface(
        onClick = onOpen, modifier = modifier, shape = RoundedCornerShape(top, top, bottom, bottom),
        color = colors.surface, border = if (grid) BorderStroke(1.dp, colors.outlineVariant) else null,
    ) {
        Box {
            Row(
                Modifier.fillMaxWidth().heightIn(min = if (grid) deviceTileHeight() else 72.dp)
                    .padding(start = pad, end = if (grid) pad else 52.dp, top = if (grid) 19.dp else 11.dp, bottom = if (grid) 14.dp else 11.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(if (grid) 8.dp else 4.dp)) {
                    val ink = if (view.overall == RouteHealth.OFFLINE) colors.onSurfaceVariant else colors.onSurface
                    if (grid) {
                        Box(Modifier.padding(bottom = 12.dp)) {
                            Icon(painterResource(R.drawable.ic_computer), null, Modifier.size(24.dp), tint = ink)
                            StatusDot(view.overall, Modifier.align(Alignment.BottomEnd).offset(5.dp, 2.dp), badge = true)
                        }
                    }
                    Text(host.name, fontSize = if (narrow) 15.sp else 17.sp, lineHeight = 22.sp, fontWeight = FontWeight.SemiBold,
                        color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    if (duplicate) OriginHint(host)
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                        if (!grid) StatusDot(view.overall)
                        val label = if (grid) routeSummary(view) else routeSummary(view) + " · " + relativeTime(host.lastUsedAt)
                        Text(label, Modifier.weight(1f), color = colors.onSurfaceVariant, fontSize = 13.sp,
                            lineHeight = 18.sp, maxLines = if (grid) 2 else 1, overflow = TextOverflow.Ellipsis)
                        if (grid) {
                            if (ms != null) LatencyText(ms)
                            else if (view.overall == RouteHealth.OFFLINE) Text(relativeTime(host.lastUsedAt), color = colors.onSurfaceVariant, fontSize = 12.sp)
                        }
                    }
                }
                if (!grid && ms != null) LatencyText(ms)
            }
            IconButton(onClick = onDetails, modifier = Modifier.align(if (grid) Alignment.TopEnd else Alignment.CenterEnd)) {
                Icon(painterResource(R.drawable.ic_more_horiz), stringResource(R.string.hostlist_card_menu_description, host.name),
                    Modifier.size(20.dp), tint = colors.onSurfaceVariant)
            }
            if (!grid && !last) HorizontalDivider(Modifier.align(Alignment.BottomCenter).padding(horizontal = pad), color = colors.outlineVariant)
        }
    }
}

@Composable
private fun deviceTileHeight() = if (LocalConfiguration.current.screenWidthDp < 350) 122.dp else 134.dp

@Composable
internal fun AddDeviceTile(onClick: () -> Unit, wide: Boolean) {
    val dark = rememberAppDarkTheme()
    val border = if (dark) Color(0xFF3876AD) else Color(0xFF83B9ED)
    val tile = Modifier.fillMaxWidth().heightIn(min = if (wide) 60.dp else deviceTileHeight())
        .clip(RoundedCornerShape(19.dp))
        .background(if (dark) Color(0xFF163455) else Color(0xFFE8F4FF))
        .drawWithCache {
            val stroke = Stroke(2.5.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(4.dp.toPx(), 4.dp.toPx())))
            onDrawBehind { drawRoundRect(border, cornerRadius = CornerRadius(19.dp.toPx()), style = stroke) }
        }
        .clickable(role = Role.Button, onClick = onClick)
    val label: @Composable () -> Unit = {
        Icon(Icons.Default.Add, null, Modifier.size(if (wide) 22.dp else 29.dp), tint = pairingAccent)
        Text(stringResource(R.string.device_add), color = pairingAccent, fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
    }
    if (wide) {
        Row(tile, verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally)) { label() }
    } else {
        Column(tile, horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterVertically)) { label() }
    }
}
