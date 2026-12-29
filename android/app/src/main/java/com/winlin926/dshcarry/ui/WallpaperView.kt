package com.winlin926.dshcarry.ui

import android.content.SharedPreferences
import android.graphics.Bitmap
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.*
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.*
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.data.WallpaperStore
import com.winlin926.dshcarry.model.*
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

internal val Landscape.resource get() = when (this) {
    Landscape.MOON -> R.drawable.device_city
    Landscape.COAST -> R.drawable.device_coast
    Landscape.LAKE -> R.drawable.device_lake
}

internal val RippleTone.color get() = when (this) {
    RippleTone.BLUE -> Color(0xFF4398ED)
    RippleTone.ORANGE -> Color(0xFFF39354)
    RippleTone.TEAL -> Color(0xFF25B3A8)
}

@Composable
internal fun rememberWallpaperStore(): WallpaperStore {
    val app = LocalContext.current.applicationContext
    return remember(app) { WallpaperStore(app) }
}

// Both the session picker and the underlying Devices activity can edit the same computer.
@Composable
internal fun rememberWallpaper(hostId: String): DeviceWallpaper {
    val store = rememberWallpaperStore()
    var style by remember(hostId) { mutableStateOf(store.get(hostId)) }
    DisposableEffect(hostId) {
        val listener = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
            if (key == hostId) style = store.get(hostId)
        }
        store.prefs.registerOnSharedPreferenceChangeListener(listener)
        onDispose { store.prefs.unregisterOnSharedPreferenceChangeListener(listener) }
    }
    return style
}

@Composable
internal fun rememberCardPhoto(id: UUID?, sample: Int): Bitmap? {
    if (id == null) return null
    val store = rememberWallpaperStore()
    return key(id, sample) {
        produceState<Bitmap?>(null) {
            value = withContext(Dispatchers.IO) { store.load(id, sample) }
        }.value
    }
}

private val grayscale = ColorFilter.colorMatrix(ColorMatrix().apply { setToSaturation(0f) })

@Composable
internal fun Monitor(
    style: DeviceWallpaper, photo: Bitmap?, modifier: Modifier, offline: Boolean = false,
    gestures: Modifier = Modifier, guides: Boolean = false,
) {
    val filter = if (offline) grayscale else null
    Box(modifier.aspectRatio(160f / 118f).alpha(if (offline) .72f else 1f)) {
        Image(painterResource(style.landscape.resource), null, Modifier.fillMaxSize(), colorFilter = filter)
        // The existing 160 × 118 illustration has a 150 × 85 screen inset by 5 on top.
        if (style.photoId != null) WallpaperSurface(style, photo,
            Modifier.align(BiasAlignment(0f, 10f / 33f - 1f)).fillMaxWidth(150f / 160f)
                .clip(RoundedCornerShape(5)).then(gestures), guides, filter)
    }
}

@Composable
internal fun WallpaperSurface(
    style: DeviceWallpaper, photo: Bitmap?, modifier: Modifier, guides: Boolean = false, filter: ColorFilter? = null,
) {
    val screen = modifier.aspectRatio(WallpaperCrop.SCREEN).clipToBounds()
    if (style.photoId == null) {
        Image(painterResource(style.landscape.resource), null, screen.graphicsLayer {
            scaleX = 160f / 150f
            scaleY = 118f / 85f
            translationY = size.height * 11.5f / 85f
        }, contentScale = ContentScale.FillBounds)
        return
    }
    val crop = style.crop
    // Upscaling a tiny center crop creates a soft backdrop even on pre-Android 12 devices.
    val backdrop = remember(photo, crop.fit) {
        if (photo == null || !crop.fit) null else {
            val w = minOf(photo.width, (photo.height * WallpaperCrop.SCREEN).toInt())
            val h = minOf(photo.height, (photo.width / WallpaperCrop.SCREEN).toInt().coerceAtLeast(1))
            val left = (photo.width - w) / 2
            val top = (photo.height - h) / 2
            val tiny = Bitmap.createBitmap(14, 8, Bitmap.Config.ARGB_8888)
            android.graphics.Canvas(tiny).drawBitmap(photo, android.graphics.Rect(left, top, left + w, top + h),
                android.graphics.Rect(0, 0, 14, 8), android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG))
            tiny.asImageBitmap()
        }
    }
    Canvas(screen.background(Color(0xFF17243A))) {
        if (photo == null) return@Canvas
        if (backdrop != null) {
            withTransform({ scale(size.width / backdrop.width, size.height / backdrop.height, Offset.Zero) }) {
                drawImage(backdrop, alpha = .72f, colorFilter = filter)
            }
        }
        val scale = size.height / photo.height * crop.scale(photo.width.toFloat() / photo.height)
        val left = size.width / 2 - photo.width * scale * (if (crop.fit) .5f else crop.x)
        val top = size.height / 2 - photo.height * scale * (if (crop.fit) .5f else crop.y)
        withTransform({ translate(left, top); scale(scale, scale, Offset.Zero) }) {
            drawImage(photo.asImageBitmap(), colorFilter = filter)
        }
        if (guides) for (n in 1..2) {
            val x = size.width * n / 3
            val y = size.height * n / 3
            drawLine(Color.White.copy(.55f), Offset(x, 0f), Offset(x, size.height))
            drawLine(Color.White.copy(.55f), Offset(0f, y), Offset(size.width, y))
        }
    }
}
