package com.winlin926.dshcarry.ui

import android.graphics.Bitmap
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.model.*

private val Landscape.label get() = when (this) {
    Landscape.MOON -> R.string.wallpaper_moon
    Landscape.COAST -> R.string.wallpaper_coast
    Landscape.LAKE -> R.string.wallpaper_lake
}

private val RippleTone.label get() = when (this) {
    RippleTone.BLUE -> R.string.wallpaper_blue
    RippleTone.ORANGE -> R.string.wallpaper_orange
    RippleTone.TEAL -> R.string.wallpaper_teal
}

@Composable
internal fun WallpaperEntry(id: String, onClick: () -> Unit) {
    val style = rememberWallpaper(id)
    val colors = MaterialTheme.colorScheme
    Surface(onClick, shape = RoundedCornerShape(17.dp), color = colors.surfaceContainer) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 13.dp),
            horizontalArrangement = Arrangement.spacedBy(13.dp), verticalAlignment = Alignment.CenterVertically) {
            WallpaperSurface(style, rememberCardPhoto(style.photoId, 4), Modifier.width(74.dp).clip(RoundedCornerShape(8.dp)))
            Column(Modifier.weight(1f)) {
                Text(stringResource(R.string.wallpaper_title), fontSize = 15.sp, fontWeight = FontWeight.Medium)
                val name = if (style.photoId == null) style.landscape.label else R.string.wallpaper_photo
                Text(stringResource(R.string.wallpaper_summary, stringResource(name), stringResource(style.tone.label)),
                    fontSize = 13.sp, color = colors.onSurfaceVariant)
            }
            Chevron()
        }
    }
}

@Composable
private fun Chevron() {
    Icon(painterResource(R.drawable.ic_chevron_right), null, Modifier.size(17.dp),
        tint = MaterialTheme.colorScheme.onSurfaceVariant)
}

@Composable
internal fun WallpaperOptions(
    style: DeviceWallpaper, recent: DeviceWallpaper?, photo: Bitmap?,
    select: (DeviceWallpaper) -> Unit, pick: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth().selectableGroup().padding(horizontal = 2.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Landscape.entries.forEach { landscape ->
            val selected = style.photoId == null && style.landscape == landscape
            Column(
                Modifier.weight(1f).clip(RoundedCornerShape(15.dp))
                    .selectable(selected, role = Role.RadioButton) {
                        if (!selected) select(DeviceWallpaper(landscape))
                    },
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                val border = if (selected) Modifier.border(2.dp, carryAccent, RoundedCornerShape(15.dp)) else Modifier
                Box(border.padding(4.dp)) {
                    WallpaperSurface(DeviceWallpaper(landscape), null, Modifier.fillMaxWidth().clip(RoundedCornerShape(11.dp)))
                    if (selected) Icon(painterResource(R.drawable.ic_check), null,
                        Modifier.align(Alignment.BottomEnd).padding(5.dp).size(19.dp).background(Color(0xFFC45330), CircleShape)
                            .padding(3.dp), tint = Color.White)
                }
                Text(stringResource(landscape.label), Modifier.padding(top = 2.dp, bottom = 4.dp), fontSize = 13.sp,
                    fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
                    color = if (selected) carryAccent else colors.onSurfaceVariant)
            }
        }
    }
    Spacer(Modifier.height(11.dp))
    Column(Modifier.fillMaxWidth().clip(RoundedCornerShape(17.dp)).background(colors.surfaceContainer)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Row(Modifier.weight(1f).clickable(role = Role.Button) { if (recent != null) select(recent) else pick() }
                .heightIn(min = 56.dp).padding(horizontal = 14.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                if (recent == null) Icon(painterResource(R.drawable.ic_wallpaper_photo), null, Modifier.size(22.dp), tint = pairingAccent)
                else WallpaperSurface(recent, photo, Modifier.width(43.dp).clip(RoundedCornerShape(6.dp)))
                val text = when {
                    recent != null -> R.string.wallpaper_recent
                    style.photoId != null -> R.string.wallpaper_replace
                    else -> R.string.wallpaper_pick
                }
                Text(stringResource(text), Modifier.weight(1f), fontSize = 15.sp, fontWeight = FontWeight.Medium)
                Chevron()
            }
            if (recent != null || style != DeviceWallpaper()) {
                VerticalDivider(Modifier.height(17.dp))
                TextButton(onClick = { if (recent != null) pick() else select(DeviceWallpaper()) }) {
                    Text(stringResource(if (recent != null) R.string.wallpaper_other else R.string.wallpaper_default),
                        Modifier.padding(horizontal = 5.dp), fontSize = 13.sp, color = carryAccent)
                }
            }
        }
        HorizontalDivider(Modifier.padding(start = 46.dp, end = 16.dp))
        Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).padding(start = 14.dp, end = 6.dp).selectableGroup(),
            verticalAlignment = Alignment.CenterVertically) {
            Icon(painterResource(R.drawable.ic_wallpaper_waves), null, Modifier.size(22.dp), tint = style.tone.color)
            Text(stringResource(R.string.wallpaper_tone), Modifier.weight(1f).padding(start = 10.dp),
                fontSize = 15.sp, fontWeight = FontWeight.Medium)
            RippleTone.entries.forEach { tone ->
                val label = stringResource(tone.label)
                val selected = tone == style.tone
                Box(Modifier.size(48.dp).clip(CircleShape).semantics { contentDescription = label }
                    .selectable(selected, role = Role.RadioButton) { select(style.copy(tone = tone)) },
                    contentAlignment = Alignment.Center) {
                    if (selected) Spacer(Modifier.size(32.dp).border(2.dp, tone.color, CircleShape))
                    Spacer(Modifier.size(24.dp).background(tone.color, CircleShape))
                    if (selected) Icon(painterResource(R.drawable.ic_check), null, Modifier.size(16.dp), tint = Color.White)
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun CropControls(crop: WallpaperCrop, aspect: Float, change: (WallpaperCrop) -> Unit) {
    val colors = MaterialTheme.colorScheme
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.selectableGroup().clip(RoundedCornerShape(11.dp)).background(colors.surfaceContainer).padding(3.dp)) {
            listOf(false, true).forEach { fit ->
                val selected = crop.fit == fit
                Box(Modifier.clip(RoundedCornerShape(9.dp))
                    .background(if (selected) colors.surface else Color.Transparent)
                    .selectable(selected, role = Role.RadioButton) { change(crop.copy(fit = fit)) }
                    .sizeIn(minWidth = 48.dp, minHeight = 32.dp), contentAlignment = Alignment.Center) {
                    Text(stringResource(if (fit) R.string.wallpaper_fit else R.string.wallpaper_fill),
                        fontSize = 13.sp, color = if (selected) colors.onSurface else colors.onSurfaceVariant)
                }
            }
        }
        val zoomLabel = stringResource(R.string.wallpaper_zoom)
        val accent = carryAccent
        Row(Modifier.weight(1f).padding(start = 12.dp).alpha(if (crop.fit) .38f else 1f),
            verticalAlignment = Alignment.CenterVertically) {
            Text("−", color = colors.onSurfaceVariant)
            Slider(value = crop.zoom, onValueChange = { change(crop.adjust(aspect, it)) },
                modifier = Modifier.weight(1f).padding(horizontal = 5.dp).semantics { contentDescription = zoomLabel },
                enabled = !crop.fit, valueRange = WallpaperCrop.ZOOM,
                thumb = { Spacer(Modifier.size(18.dp).background(accent, CircleShape).border(2.dp, colors.surface, CircleShape)) },
                track = {
                    val range = WallpaperCrop.ZOOM
                    val progress = (crop.zoom - range.start) / (range.endInclusive - range.start)
                    Box(Modifier.fillMaxWidth().height(4.dp).background(colors.outlineVariant, CircleShape)) {
                        Spacer(Modifier.fillMaxWidth(progress).fillMaxHeight().background(accent, CircleShape))
                    }
                })
            Text("+", color = colors.onSurfaceVariant)
        }
        IconButton(onClick = { change(WallpaperCrop()) }, enabled = !crop.fit && crop != WallpaperCrop()) {
            Icon(painterResource(R.drawable.ic_wallpaper_reset), stringResource(R.string.wallpaper_reset_crop), Modifier.size(18.dp))
        }
    }
}
