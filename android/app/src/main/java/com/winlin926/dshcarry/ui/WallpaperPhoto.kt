package com.winlin926.dshcarry.ui

import android.content.ContentResolver
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.graphics.PorterDuff
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import com.winlin926.dshcarry.model.RippleTone
import com.winlin926.dshcarry.model.photoTone
import java.io.IOException
import kotlin.math.roundToInt

private const val IMAGE_EDGE = 2048

internal fun importWallpaper(resolver: ContentResolver, uri: Uri): Pair<Bitmap, RippleTone> {
    val bitmap = if (Build.VERSION.SDK_INT >= 28) {
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(resolver, uri)) { decoder, info, _ ->
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            decoder.isMutableRequired = true
            val w = info.size.width
            val h = info.size.height
            val scale = IMAGE_EDGE.toFloat() / maxOf(w, h)
            if (scale < 1f) decoder.setTargetSize(
                (w * scale).roundToInt().coerceAtLeast(1), (h * scale).roundToInt().coerceAtLeast(1),
            )
        }
    } else decodeLegacyPhoto(resolver, uri)
    // Draw the same screen behind transparent pixels before the JPEG copy is made.
    if (bitmap.hasAlpha()) Canvas(bitmap).drawColor(0xFF17243A.toInt(), PorterDuff.Mode.DST_OVER)
    val sample = Bitmap.createScaledBitmap(bitmap, 20, 20, true)
    val pixels = IntArray(400)
    sample.getPixels(pixels, 0, 20, 0, 0, 20, 20)
    return bitmap to photoTone(pixels)
}

// Android 8 does not apply EXIF orientation when sampling a camera photo.
private fun decodeLegacyPhoto(resolver: ContentResolver, uri: Uri): Bitmap {
    fun stream() = resolver.openInputStream(uri) ?: throw IOException()
    val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    stream().use { BitmapFactory.decodeStream(it, null, options) }
    options.inJustDecodeBounds = false
    options.inMutable = true
    options.inSampleSize = 1
    while (maxOf(options.outWidth, options.outHeight) / options.inSampleSize > IMAGE_EDGE) options.inSampleSize *= 2
    val bitmap = stream().use { BitmapFactory.decodeStream(it, null, options) } ?: throw IOException()
    val orientation = stream().use { ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1) }
    val matrix = Matrix().apply {
        when (orientation) {
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> setScale(-1f, 1f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> setScale(1f, -1f)
            ExifInterface.ORIENTATION_ROTATE_180 -> setRotate(180f)
            ExifInterface.ORIENTATION_ROTATE_90 -> setRotate(90f)
            ExifInterface.ORIENTATION_ROTATE_270 -> setRotate(-90f)
            ExifInterface.ORIENTATION_TRANSPOSE -> { setRotate(90f); postScale(-1f, 1f) }
            ExifInterface.ORIENTATION_TRANSVERSE -> { setRotate(-90f); postScale(-1f, 1f) }
        }
    }
    return Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
}
