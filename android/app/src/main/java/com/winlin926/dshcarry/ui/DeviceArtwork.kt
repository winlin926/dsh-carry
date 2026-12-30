package com.winlin926.dshcarry.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandHorizontally
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkHorizontally
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.center
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.model.DeviceWallpaper
import com.winlin926.dshcarry.model.RouteHealth
import kotlinx.coroutines.delay

// Only the drawing layer reads the clock. Scrolling, probes and the rest of the screen never
// depend on a frame tick, and no animation runs behind a dialog or another activity.
@Composable
internal fun drawingClock(period: Int): State<Float> {
    if (!LocalWindowInfo.current.isWindowFocused) return rememberUpdatedState(0f)
    val clock = rememberInfiniteTransition(label = "device").animateFloat(
        initialValue = 0f, targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(period, easing = LinearEasing)),
        label = "phase",
    )
    // Only the slow decorative layers need 30 distinct phases per second. Keep the system motion scale.
    return remember(clock, period) {
        val steps = period * 30 / 1000f
        derivedStateOf(structuralEqualityPolicy()) { (clock.value * steps).toInt() / steps }
    }
}

@Composable
internal fun DeviceIllustration(
    style: DeviceWallpaper, health: RouteHealth, modifier: Modifier, centered: Boolean = false,
) {
    Box(modifier, contentAlignment = Alignment.Center) {
        if (health == RouteHealth.ONLINE) DeviceRipples(style.tone.color, centered)
        Monitor(style, rememberCardPhoto(style.photoId, 2),
            Modifier.fillMaxWidth(if (centered) .575f else 1f), offline = health == RouteHealth.OFFLINE)
    }
}

@Composable
internal fun BoxScope.DeviceRipples(color: Color, centered: Boolean) {
    val clock = drawingClock(8000)
    // Isolate the fade to the ripples, leaving the monitor and card background intact.
    val layer = if (centered) CompositingStrategy.Offscreen else CompositingStrategy.Auto
    Spacer(Modifier.matchParentSize().graphicsLayer(compositingStrategy = layer).drawWithCache {
        val radius = if (centered) size.width / 2 else size.width * 1.4f
        val start = if (centered) .5f else .275f
        val fade = if (centered) Brush.verticalGradient(
            0f to Color.Transparent, .4f to color.copy(.65f), .6f to color.copy(.65f), 1f to Color.Transparent,
        ) else null
        val ring = Brush.radialGradient(
            .73f to Color.Transparent, .86f to color.copy(.06f), .94f to color.copy(.24f),
            .985f to color.copy(.55f), 1f to Color.Transparent, center = size.center, radius = radius,
        )
        val wash = Brush.radialGradient(listOf(color.copy(.11f), Color.Transparent), size.center, radius)
        onDrawBehind {
            drawCircle(wash, radius)
            val phase = clock.value
            repeat(5) { index ->
                val t = (phase + index * .2f) % 1f
                val opacity = if (t < .2f) t * 4f else (1f - t) * (1f - t) * 1.25f
                scale(start + (1f - start) * t) { drawCircle(ring, radius, alpha = opacity) }
            }
            if (fade != null) drawRect(fade, blendMode = BlendMode.DstIn)
        }
    })
}

@Composable
private fun compactWhileScrolling(scroll: LazyGridState): Boolean {
    // At the top (including lists that fit), even a pull-to-refresh must leave the label visible.
    if (!scroll.canScrollBackward) return false
    var compact by remember(scroll) { mutableStateOf(false) }
    val moving = scroll.isScrollInProgress
    val forward = scroll.lastScrolledForward
    val backward = scroll.lastScrolledBackward
    LaunchedEffect(moving, forward, backward) {
        // Dragging past the end consumes no distance in either direction.
        when {
            !moving -> {
                delay(1_300)
                compact = false
            }
            forward -> compact = true
            backward -> compact = false
        }
    }
    return compact
}

private val pillEasing = CubicBezierEasing(.2f, .8f, .18f, 1f)

internal fun Modifier.deviceWave(color: Color, levelInset: Dp = 7.dp, phase: () -> Float = { 0f }) = drawWithCache {
    val level = size.height - levelInset.toPx()
    val wave = Path().apply {
        moveTo(0f, level)
        repeat(4) { i ->
            val dy = if (i % 2 == 0) -6.dp.toPx() else 6.dp.toPx()
            quadraticTo(size.width * (i + .5f) / 2, level + dy, size.width * (i + 1) / 2, level)
        }
        lineTo(2 * size.width, size.height)
        lineTo(0f, size.height)
        close()
    }
    onDrawBehind {
        translate(-phase() * size.width) { drawPath(wave, color) }
    }
}

@Composable
internal fun AddDeviceButton(onClick: () -> Unit, scroll: LazyGridState?, modifier: Modifier = Modifier) {
    val compact = scroll != null && compactWhileScrolling(scroll)
    val duration = if (compact) 620 else 730
    val expansion by animateFloatAsState(
        if (compact) 0f else 1f, tween(duration, easing = pillEasing), label = "add device",
    )
    val label = stringResource(R.string.device_add)
    val clock = drawingClock(7000)
    Surface(
        onClick, modifier.semantics { role = Role.Button }, shape = CircleShape,
        color = deviceBlue, contentColor = Color.White,
    ) {
        Box(contentAlignment = Alignment.Center) {
            Spacer(Modifier.matchParentSize().graphicsLayer().deviceWave(Color(0x529BDEFF)) { clock.value })
            Row(
                Modifier.heightIn(min = 52.dp).padding(horizontal = 12.dp * (1f + expansion)),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Default.Add, label, Modifier.size(28.dp).graphicsLayer {
                    scaleX = 1.18f - .18f * expansion
                    scaleY = scaleX
                })
                AnimatedVisibility(
                    visible = !compact,
                    enter = expandHorizontally(tween(duration, easing = pillEasing), Alignment.Start) + fadeIn(tween(290, 210)),
                    exit = shrinkHorizontally(tween(duration, easing = pillEasing), Alignment.Start) + fadeOut(tween(290)),
                ) {
                    Text(label, Modifier.clearAndSetSemantics {}.padding(start = 6.dp, end = 4.dp),
                        fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}
