package com.winlin926.dshcarry.data

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.AtomicFile
import androidx.core.util.tryWrite
import com.winlin926.dshcarry.model.DeviceWallpaper
import com.winlin926.dshcarry.model.Landscape
import com.winlin926.dshcarry.model.RippleTone
import com.winlin926.dshcarry.model.WallpaperCrop
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.UUID

internal fun DeviceWallpaper.encode(): String = JSONObject().apply {
    put("tone", tone.name)
    if (photoId == null) put("landscape", landscape.name) else {
        put("photo", photoId.toString())
        put("x", crop.x.toDouble())
        put("y", crop.y.toDouble())
        put("zoom", crop.zoom.toDouble())
        put("fit", crop.fit)
    }
}.toString()

internal fun decodeWallpaper(raw: String?): DeviceWallpaper {
    if (raw == null) return DeviceWallpaper()
    return runCatching {
        val obj = JSONObject(raw)
        val tone = RippleTone.valueOf(obj.getString("tone"))
        if (obj.has("photo")) DeviceWallpaper(
            tone = tone, photoId = UUID.fromString(obj.getString("photo")),
            crop = WallpaperCrop(obj.getDouble("x").toFloat(), obj.getDouble("y").toFloat(),
                obj.getDouble("zoom").toFloat(), obj.getBoolean("fit")),
        ) else DeviceWallpaper(Landscape.valueOf(obj.getString("landscape")), tone)
    }.getOrDefault(DeviceWallpaper())
}

internal class WallpaperStore(context: Context) {
    private val app = context.applicationContext
    val prefs = app.getSharedPreferences("device_wallpapers", Context.MODE_PRIVATE)

    fun get(hostId: String) = decodeWallpaper(prefs.getString(hostId, null))

    private fun file(id: UUID) = File(app.noBackupFilesDir, "wallpaper-$id.jpg")

    fun load(id: UUID, sample: Int): Bitmap? = try {
        file(id).inputStream().use {
            BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample })
        }
    } catch (_: IOException) {
        null
    }

    // Publish a new photo only after its private copy is complete. Reframing reuses the original.
    fun save(hostId: String, next: DeviceWallpaper, photo: Bitmap?) {
        val raw = prefs.getString(hostId, null)
        val old = decodeWallpaper(raw)
        if (next == old) return
        val fresh = next.photoId?.takeIf { it != old.photoId }
        if (fresh != null) AtomicFile(file(fresh)).tryWrite {
            if (!photo!!.compress(Bitmap.CompressFormat.JPEG, 94, it)) throw IOException()
        }
        val edit = prefs.edit()
        if (next == DeviceWallpaper()) edit.remove(hostId) else edit.putString(hostId, next.encode())
        if (!edit.commit()) {
            // SharedPreferences updates its in-memory value even if the disk write fails.
            prefs.edit().putString(hostId, raw).apply()
            fresh?.let { file(it).delete() }
            throw IOException()
        }
        if (old.photoId != next.photoId) old.photoId?.let { file(it).delete() }
    }

    // A verified second route can collapse into a previously paired computer.
    fun remove(id: String, mergedInto: String? = null) {
        val raw = prefs.getString(id, null) ?: return
        val transfer = mergedInto != null && !prefs.contains(mergedInto)
        val edit = prefs.edit().remove(id)
        if (transfer) edit.putString(mergedInto, raw)
        edit.apply()
        if (!transfer) decodeWallpaper(raw).photoId?.let { file(it).delete() }
    }
}
