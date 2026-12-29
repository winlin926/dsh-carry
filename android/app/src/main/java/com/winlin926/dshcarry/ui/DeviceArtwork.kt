package com.winlin926.dshcarry.ui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.State
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.center
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.ColorMatrix
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.winlin926.dshcarry.R

// Only the drawing layer reads the clock. Scrolling, probes and the rest of the screen never
// depend on a frame tick, and no animation runs behind a dialog or another activity.
@Composable
private fun drawingClock(period: Int): State<Float> {
    if (!LocalWindowInfo.current.isWindowFocused) return rememberUpdatedState(0f)
    return rememberInfiniteTransition(label = "device").animateFloat(
        initialValue = 0f, targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(period, easing = LinearEasing)),
        label = "phase",
    )
}

private val landscapes = intArrayOf(R.drawable.device_coast, R.drawable.device_lake, R.drawable.device_city)
private val grayscale = ColorFilter.colorMatrix(ColorMatrix().apply { setToSaturation(0f) })

@Composable
internal fun DeviceIllustration(id: String, online: Boolean, offline: Boolean, modifier: Modifier) {
    Box(modifier.aspectRatio(160f / 118f)) {
        if (online) {
            val clock = drawingClock(8000)
            Spacer(Modifier.matchParentSize().graphicsLayer().drawWithCache {
                val radius = size.width * 1.4f
                val blue = Color(0xFF158BD6)
                val ring = Brush.radialGradient(
                    .73f to Color.Transparent, .86f to blue.copy(.06f), .94f to blue.copy(.24f),
                    .985f to blue.copy(.55f), 1f to Color.Transparent, center = size.center, radius = radius,
                )
                val wash = Brush.radialGradient(listOf(blue.copy(.11f), Color.Transparent), size.center, radius)
                onDrawBehind {
                    drawCircle(wash, radius)
                    repeat(5) { index ->
                        val t = (clock.value + index * .2f) % 1f
                        val opacity = if (t < .2f) t * 4f else (1f - t) * (1f - t) * 1.25f
                        scale(.275f + .725f * t) { drawCircle(ring, radius, alpha = opacity) }
                    }
                }
            })
        }
        Image(
            painterResource(landscapes[Math.floorMod(id.hashCode(), landscapes.size)]),
            contentDescription = null,
            modifier = Modifier.fillMaxSize(),
            colorFilter = if (offline) grayscale else null,
            alpha = if (offline) .7f else 1f,
        )
    }
}

@Composable
internal fun AddDeviceButton(onClick: () -> Unit) {
    val clock = drawingClock(5600)
    Surface(onClick, Modifier.size(60.dp), shape = CircleShape, color = Color(0xFF1088D8)) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Spacer(Modifier.matchParentSize().drawWithCache {
                val cycle = size.width * 4 / 3
                fun wave(level: Float, rise: Float) = Path().apply {
                    moveTo(0f, level)
                    repeat(4) { i ->
                        val dy = if (i % 2 == 0) rise else -rise
                        quadraticTo(cycle * (i + .5f) / 2, level + dy, cycle * (i + 1) / 2, level)
                    }
                    lineTo(2 * cycle, size.height)
                    lineTo(0f, size.height)
                    close()
                }
                val back = wave(38.dp.toPx(), 11.dp.toPx())
                val front = wave(45.dp.toPx(), -12.dp.toPx())
                onDrawBehind {
                    val t = clock.value
                    translate((t - 1) * cycle) { drawPath(back, Color(0xFF00C8F8)) }
                    translate(-t * cycle) { drawPath(front, Color(0xFF1848B0)) }
                }
            })
            Icon(Icons.Default.Add, stringResource(R.string.device_add), Modifier.size(36.dp), tint = Color.White)
        }
    }
}
