package com.winlin926.dshcarry.model

import java.util.UUID
import kotlin.math.max
import kotlin.math.min

internal enum class RippleTone { BLUE, ORANGE, TEAL }

internal enum class Landscape(val tone: RippleTone) {
    MOON(RippleTone.BLUE), COAST(RippleTone.ORANGE), LAKE(RippleTone.TEAL)
}

internal data class DeviceWallpaper(
    val landscape: Landscape = Landscape.MOON,
    val tone: RippleTone = landscape.tone,
    val photoId: UUID? = null,
    val crop: WallpaperCrop = WallpaperCrop(),
)

// Coordinates are fractions of the source image. The same crop fits every monitor size.
internal data class WallpaperCrop(
    val x: Float = .5f,
    val y: Float = .5f,
    val zoom: Float = 1f,
    val fit: Boolean = false,
) {
    fun scale(aspect: Float): Float = if (fit) min(1f, SCREEN / aspect) else max(1f, SCREEN / aspect) * zoom

    // Pan and focus are measured in viewport fractions relative to its center.
    fun adjust(
        aspect: Float, targetZoom: Float, dx: Float = 0f, dy: Float = 0f,
        focusX: Float = 0f, focusY: Float = 0f,
    ): WallpaperCrop {
        val next = targetZoom.coerceIn(ZOOM)
        fun center(position: Float, span: Float, pan: Float, focus: Float): Float {
            val fraction = span / next
            return (position + focus * (span / zoom - fraction) - pan * fraction)
                .coerceIn(fraction / 2, 1f - fraction / 2)
        }
        return copy(
            x = center(x, min(1f, SCREEN / aspect), dx, focusX),
            y = center(y, min(1f, aspect / SCREEN), dy, focusY),
            zoom = next,
        )
    }

    companion object {
        const val SCREEN = 30f / 17f
        val ZOOM = 1f..4f
    }
}

internal fun photoTone(pixels: IntArray): RippleTone {
    val scores = IntArray(RippleTone.entries.size)
    for (pixel in pixels) {
        val r = pixel shr 16 and 255
        val g = pixel shr 8 and 255
        val b = pixel and 255
        val tone = when {
            r >= g && r > b -> RippleTone.ORANGE
            g >= b * .91f && g > r -> RippleTone.TEAL
            else -> RippleTone.BLUE
        }
        scores[tone.ordinal] += maxOf(r, g, b) - minOf(r, g, b)
    }
    return RippleTone.entries.maxBy { scores[it.ordinal] }
}
