package com.winlin926.dshcarry.ui

import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.unit.dp
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.sin
import kotlin.math.sqrt

internal val WakeBaseline = 32.dp

/** Sample the displayed position, not the arrival rate of the boot events. */
internal class WakeMotion {
    class Drop {
        var origin = 0f
        var energy = 0f
        var age = 1f
    }

    val drops = Array(5) { Drop() }
    var energy = 0f
        private set
    private var lastClock = -1f
    private var lastProgress = 0f
    private var nextDrop = 0
    private var distance = 0f

    fun advance(clock: Float, progress: Float) {
        // Reuse the logo's three-second cycle. Never emit a burst on reveal or resume.
        val dt = ((clock - lastClock + 1f) % 1f) * 3f
        val moved = (progress - lastProgress).coerceAtLeast(0f)
        val reset = lastClock < 0f || dt > 0.25f || progress < lastProgress
        lastProgress = progress
        lastClock = clock
        if (reset) {
            energy = 0f
            drops.forEach { it.age = 1f }
            distance = 0f
            return
        }
        if (dt <= 0f) return
        val speed = sqrt((moved / dt / 0.20f).coerceAtMost(1f))
        val response = if (speed > energy) 0.065f else 0.17f
        energy += (speed - energy) * (1f - exp(-dt / response))
        drops.forEachIndexed { i, drop ->
            if (drop.age < 1f) drop.age += dt / (0.36f + i * 0.043f)
        }
        distance += moved
        val drop = drops[nextDrop]
        if (distance >= 0.014f && energy > 0.24f && drop.age >= 1f && progress < 0.99f) {
            drop.origin = progress
            drop.energy = energy
            drop.age = 0f
            nextDrop = (nextDrop + 1) % drops.size
            distance = 0f
        }
    }
}

@Composable
internal fun LaunchProgressTrack(
    progress: () -> Float,
    clock: () -> Float,
    stalled: Boolean,
    track: Color,
    dark: Boolean,
) {
    val motion = remember(stalled) { WakeMotion() }
    Spacer(
        Modifier.fillMaxWidth().height(WakeBaseline + 5.dp).drawWithCache {
            // Draw in dp, with the origin at the left end of the waterline.
            val width = size.width / density
            val radius = CornerRadius(2f)
            val colors = when {
                stalled -> listOf(Color(0xFFD97706), Color(0xFFF59E0B))
                dark -> listOf(Color(0xFF497FED), Color(0xFF1AB4FE), Color(0xFF56EEFF))
                else -> listOf(Color(0xFF224FC0), Color(0xFF107DE6), Color(0xFF00C4EF))
            }
            val gradient = Brush.horizontalGradient(colors, endX = width)
            val spray = if (dark) Color(0xFF70EDFF) else Color(0xFF24BEF2)
            val crest = Brush.linearGradient(
                listOf(Color(0xFF1183E9), Color(0xFF03ADF0), spray),
                start = Offset(-32f, 0f), end = Offset(-7f, -13f),
            )
            val wave = Path()
            val wake = Path().apply {
                moveTo(-39f, 0f)
                quadraticTo(-33f, -1f, -35f, -5f)
                cubicTo(-31f, -5f, -31f, -2f, -27f, -3f)
                quadraticTo(-22f, -4f, -27f, -10f)
                cubicTo(-20f, -9f, -14f, -2f, -3f, 0f)
            }
            val foam = Path().apply {
                moveTo(-25f, -1f)
                cubicTo(-17f, -1f, -12f, -3f, -12f, -10f)
                cubicTo(-10f, -4f, -5f, -6f, -2f, -1f)
                cubicTo(-11f, -4f, -15f, 1f, -25f, -1f)
            }
            onDrawBehind {
                val fraction = progress().coerceIn(0f, 1f)
                val x = fraction * width
                scale(density, pivot = Offset.Zero) {
                    translate(top = WakeBaseline.value) {
                        drawRoundRect(track, Offset(0f, -2f), Size(width, 4f), radius)
                        if (x <= 0f) return@translate
                        scale(fraction, 1f, pivot = Offset.Zero) {
                            drawRoundRect(gradient, Offset(0f, -2f), Size(width, 4f), CornerRadius(2f / fraction, 2f))
                        }
                        if (stalled) return@translate
                        val phase = clock()
                        motion.advance(phase, fraction)
                        val pulse = sin(phase * (10 * PI).toFloat())
                        val strength = motion.energy
                        val rise = (0.23f + strength * 0.83f) * (1f + 0.09f * pulse) *
                            (x / 26f).coerceAtMost(1f) * ((1f - fraction) * 18f).coerceAtMost(1f)
                        if (rise > 0f) {
                            translate(left = x) {
                                scale(minOf(0.76f + 0.32f * strength, x / 40f), rise, pivot = Offset.Zero) {
                                    drawPath(wake, spray, alpha = 0.46f)
                                    wave.rewind()
                                    wave.moveTo(-39f, 0f)
                                    wave.cubicTo(-32f, -1f, -30f, -3f, -32f, -6f)
                                    wave.cubicTo(-27f, -6f, -27f, -2f, -23f, -3f)
                                    wave.cubicTo(-16f, -4f, -26f, -9f, -19f, -12f)
                                    wave.quadraticTo(-22f, -7f, -16f, -7f)
                                    wave.cubicTo(-11f, -7f, -13f, -15f, -18f - pulse * 2f, -14f)
                                    wave.cubicTo(-14f, -18f, -7f, -14f, -5f, -8f)
                                    wave.cubicTo(-4f, -5f, -1f, -5f, 0f, 0f)
                                    wave.close()
                                    drawPath(wave, crest)
                                    drawPath(foam, Color(0xCDEAFBFF))
                                }
                            }
                        }
                        motion.drops.forEachIndexed { i, drop ->
                            val u = drop.age
                            if (u >= 1f) return@forEachIndexed
                            // Water leaves the crest in world coordinates and falls independently.
                            val left = drop.origin * width - 7f - i * 2f - u * (8f + 9f * drop.energy)
                            val height = drop.energy * (1f - u) * (12f + 4f * u * (17f - i * 1.8f))
                            if (left >= 2f) {
                                drawCircle(
                                    spray, (1.8f - i * 0.19f) * (1f - u * 0.45f), Offset(left, -height),
                                    alpha = minOf(1f, u * 10f, (1f - u) * 3f) * drop.energy,
                                )
                            }
                        }
                    }
                }
            }
        },
    )
}

@Composable
internal fun LaunchTide(modifier: Modifier, dark: Boolean) {
    Spacer(
        modifier.fillMaxWidth().height(120.dp).drawWithCache {
            val tint = if (dark) Color(0xFF22A7FF) else Color(0xFF56C8FF)
            val wash = Brush.verticalGradient(listOf(tint.copy(alpha = 0.14f), tint.copy(alpha = 0.02f)), endY = 124f)
            val back = Path().apply {
                moveTo(0f, 11f)
                cubicTo(100f, 18f, 163f, 128f, 360f, 45f)
                lineTo(360f, 124f)
                lineTo(0f, 124f)
            }
            val front = Path().apply {
                moveTo(0f, 59f)
                cubicTo(117f, 130f, 273f, 8f, 360f, 30f)
                lineTo(360f, 124f)
                lineTo(0f, 124f)
            }
            onDrawBehind {
                scale(size.width / 360f, size.height / 124f, pivot = Offset.Zero) {
                    drawPath(back, wash)
                    drawPath(front, tint.copy(alpha = 0.10f))
                    translate(top = 18f) { drawPath(back, wash) }
                }
            }
        },
    )
}
