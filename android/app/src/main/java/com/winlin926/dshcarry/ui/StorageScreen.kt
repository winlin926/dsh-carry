package com.winlin926.dshcarry.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.data.CacheKind
import com.winlin926.dshcarry.data.CacheOwner
import com.winlin926.dshcarry.data.CacheSelection
import com.winlin926.dshcarry.data.CacheSize
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.sin

internal val CacheKind.label get() = when (this) {
    CacheKind.WEB -> R.string.storage_web
    CacheKind.OFFLINE -> R.string.storage_chats
    CacheKind.PREVIEW -> R.string.storage_previews
}

internal val CacheKind.tint: Color
    @Composable get() {
        val dark = rememberAppDarkTheme()
        return when (this) {
            CacheKind.WEB -> if (dark) Color(0xFF59ACFF) else Color(0xFF2684DF)
            CacheKind.OFFLINE -> if (dark) Color(0xFF48D3C4) else Color(0xFF20B5AB)
            CacheKind.PREVIEW -> if (dark) Color(0xFFFF9D78) else Color(0xFFEB845A)
        }
    }

@Composable
internal fun StorageScreen(storage: StorageState, onBack: () -> Unit) {
    val usage = storage.usage
    val clearing = storage.clearing
    Column(Modifier.fillMaxSize().background(pageTint).systemBarsPadding(), horizontalAlignment = Alignment.CenterHorizontally) {
        SettingsTitle(R.string.storage_title, onBack)
        if (usage == null) {
            val failed = storage.failed
            Column(Modifier.fillMaxWidth().weight(1f), verticalArrangement = Arrangement.Center,
                horizontalAlignment = Alignment.CenterHorizontally) {
                if (!failed) CircularProgressIndicator(Modifier.size(28.dp), color = deviceAccent)
                Text(stringResource(if (failed) R.string.storage_unavailable else R.string.settings_cache_calculating),
                    Modifier.padding(top = 14.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
                if (failed) TextButton(onClick = storage::refresh) { Text(stringResource(R.string.action_retry), color = deviceAccent) }
            }
            return
        }
        var choice by remember { mutableStateOf<CacheSelection?>(null) }
        val rows = remember(usage) {
            usage.byOwner.filter { (owner, size) -> !owner.shared || size.total > 0 }.entries
                .sortedWith(compareBy({ it.key.shared }, { -it.value.total }))
        }
        val single = rows.singleOrNull()?.key
        val total = usage.totals
        fun select(owner: CacheOwner?, kind: CacheKind? = null) {
            val size = usage.size(owner)
            choice = CacheSelection(owner, CacheKind.entries.filter { size[it] > 0 && (kind == null || it == kind) }.toSet())
        }
        Column(Modifier.widthIn(max = 600.dp).fillMaxWidth().weight(1f).verticalScroll(rememberScrollState())
            .padding(horizontal = pageInset + 1.dp).padding(top = 4.dp, bottom = 18.dp)) {
            Surface(shape = settingsShape) {
                Column(Modifier.fillMaxWidth().padding(top = if (compactSettings) 14.dp else 18.dp,
                    bottom = if (compactSettings) 12.dp else 16.dp),
                    horizontalAlignment = Alignment.CenterHorizontally) {
                    StorageDial(total)
                    Row(Modifier.fillMaxWidth().padding(horizontal = 5.dp)
                        .padding(top = if (compactSettings) 9.dp else 12.dp, bottom = if (compactSettings) 10.dp else 15.dp)) {
                        CacheKind.entries.forEach { kind ->
                            Column(Modifier.weight(1f).clickable(enabled = !clearing && total[kind] > 0,
                                role = Role.Button) { select(single, kind) }.padding(vertical = 5.dp),
                                horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                                    Box(Modifier.size(8.dp).background(if (total[kind] > 0) kind.tint else MaterialTheme.colorScheme.outline, CircleShape))
                                    Text(stringResource(kind.label), fontSize = if (compactSettings) 12.sp else 13.5.sp,
                                        lineHeight = 19.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                }
                                StorageNumber(total[kind], large = false)
                            }
                        }
                    }
                    Box(Modifier.padding(horizontal = if (compactSettings) 12.dp else 16.dp)) {
                        StorageAction(stringResource(when {
                            clearing -> R.string.settings_cache_clearing
                            total.total == 0L -> R.string.storage_nothing
                            else -> R.string.storage_clear
                        }), !clearing && total.total > 0) { select(single) }
                    }
                }
            }
            if (rows.isNotEmpty()) {
                Spacer(Modifier.height(if (compactSettings) 20.dp else 24.dp))
                SettingsGroup(if (single?.shared == false) R.string.storage_computer else R.string.storage_by_computer) {
                    rows.forEachIndexed { index, (owner, size) ->
                        if (index > 0) SettingsDivider()
                        SettingRow(
                            owner.name ?: stringResource(R.string.storage_shared),
                            Modifier.clickable(enabled = size.total > 0 && !clearing, role = Role.Button) { select(owner) },
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                SettingValue(formatCacheSize(size.total))
                                if (size.total > 0) SettingsChevron() else Spacer(Modifier.width(18.dp))
                            }
                        }
                    }
                }
            }
            if (usage.partial) {
                Text(stringResource(R.string.storage_partial), Modifier.padding(horizontal = rowInset).padding(top = 11.dp),
                    color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 20.sp)
                TextButton(onClick = storage::refresh, enabled = !clearing) { Text(stringResource(R.string.action_retry), color = deviceAccent) }
            }
            Text(stringResource(R.string.storage_overview_note), Modifier.padding(horizontal = rowInset).padding(top = 11.dp),
                color = MaterialTheme.colorScheme.onSurfaceVariant, fontSize = 13.sp, lineHeight = 20.sp)
        }
        choice?.let { selected ->
            StorageSheet(selected, usage.size(selected.owner), clearing, onDismiss = { choice = null }, onConfirm = storage::clear)
        }
    }
}

@Composable
internal fun StorageAction(text: String, enabled: Boolean, busy: Boolean = false, onClick: () -> Unit) {
    val blue = if (rememberAppDarkTheme()) Color(0xFF2077D1) else Color(0xFF146FD0)
    Button(onClick = onClick, enabled = enabled, modifier = Modifier.fillMaxWidth().heightIn(min = 49.dp),
        colors = ButtonDefaults.buttonColors(containerColor = blue, contentColor = Color.White,
            disabledContainerColor = if (busy) blue else MaterialTheme.colorScheme.surfaceVariant,
            disabledContentColor = if (busy) Color.White else MaterialTheme.colorScheme.onSurfaceVariant)) {
        if (busy) {
            CircularProgressIndicator(Modifier.size(17.dp), color = Color.White, strokeWidth = 2.dp)
            Spacer(Modifier.width(9.dp))
        }
        Text(text, fontSize = 16.sp, lineHeight = 23.sp, fontWeight = FontWeight.SemiBold, textAlign = TextAlign.Center)
    }
}

@Composable
private fun StorageNumber(bytes: Long, large: Boolean) {
    val text = formatCacheSize(bytes)
    val amount = text.substringBefore(' ')
    val numberSize = when {
        large -> if (compactSettings || amount.length > 5) 26.sp else 32.sp
        compactSettings -> 16.sp
        else -> 18.sp
    }
    Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
        Text(amount, Modifier.alignByBaseline(), fontWeight = FontWeight.SemiBold, letterSpacing = if (large) (-1.2).sp else (-.45).sp,
            fontSize = numberSize, lineHeight = if (large) 37.sp else 23.sp)
        Text(text.substringAfter(' '), Modifier.alignByBaseline(), fontSize = if (large) 14.sp else 12.sp, lineHeight = 16.sp)
    }
}

@Composable
private fun StorageDial(usage: CacheSize) {
    val wave = CacheKind.WEB.tint
    val blue = Brush.linearGradient(listOf(wave, deviceAccent))
    val slices = CacheKind.entries.filter { usage[it] > 0 }.map {
        usage[it] to if (it == CacheKind.WEB) blue else SolidColor(it.tint)
    }
    val track = SolidColor(MaterialTheme.colorScheme.outlineVariant)
    Box(Modifier.size(if (compactSettings) 163.dp else 180.dp), contentAlignment = Alignment.Center) {
        Canvas(Modifier.fillMaxSize()) {
            val unit = size.width / 180f
            val thickness = 17 * unit
            val radius = 80.5f * unit
            if (slices.size < 2) drawCircle(slices.firstOrNull()?.second ?: track, radius, style = Stroke(thickness))
            else {
                var start = -PI.toFloat() / 2
                for ((bytes, brush) in slices) {
                    val span = 2 * PI.toFloat() * bytes / usage.total
                    drawPath(storageSlice(center, unit, start, span), brush)
                    start += span
                }
            }
        }
        if (usage.total > 0) {
            Box(Modifier.fillMaxSize(.76f).graphicsLayer { shape = CircleShape; clip = true }
                .background(Brush.verticalGradient(listOf(Color.Transparent, wave.copy(.08f))))) {
                val clock = drawingClock(16_000)
                Spacer(Modifier.fillMaxWidth().height(35.dp).align(Alignment.BottomCenter).graphicsLayer()
                    .deviceWave(wave.copy(.14f), levelInset = 27.dp) { clock.value }
                    .deviceWave(CacheKind.OFFLINE.tint.copy(.13f), levelInset = 23.dp) { 1f - clock.value })
            }
        }
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            StorageNumber(usage.total, large = true)
            Text(stringResource(if (usage.total == 0L) R.string.storage_empty else R.string.storage_cache),
                fontSize = 13.sp, lineHeight = 19.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

// Round the four corners without expanding small categories beyond their actual share.
private fun storageSlice(center: Offset, unit: Float, start: Float, span: Float): Path {
    val gap = minOf(.025f, span * .14f)
    val from = start + gap
    val to = start + span - gap
    val corner = minOf(5.5f, 72 * (to - from) * .46f)
    val outer = corner / 89
    val inner = corner / 72
    fun point(angle: Float, radius: Float) = center + Offset(cos(angle), sin(angle)) * (radius * unit)
    fun Path.round(control: Offset, end: Offset) = quadraticTo(control.x, control.y, end.x, end.y)
    return Path().apply {
        arcToRad(Rect(center, 89 * unit), from + outer, to - from - 2 * outer, true)
        round(point(to, 89f), point(to, 89 - corner))
        point(to, 72 + corner).let { lineTo(it.x, it.y) }
        round(point(to, 72f), point(to - inner, 72f))
        arcToRad(Rect(center, 72 * unit), to - inner, from - to + 2 * inner, false)
        round(point(from, 72f), point(from, 72 + corner))
        point(from, 89 - corner).let { lineTo(it.x, it.y) }
        round(point(from, 89f), point(from + outer, 89f))
        close()
    }
}
