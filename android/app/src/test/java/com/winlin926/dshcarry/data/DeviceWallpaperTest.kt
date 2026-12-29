package com.winlin926.dshcarry.data

import com.winlin926.dshcarry.model.*
import java.util.UUID
import org.junit.Assert.assertEquals
import org.junit.Test

class DeviceWallpaperTest {
    @Test fun presetsHaveMatchingDefaultsAndKeepOverrides() {
        assertEquals(DeviceWallpaper(), decodeWallpaper(null))
        assertEquals(RippleTone.BLUE, DeviceWallpaper().tone)
        assertEquals(RippleTone.ORANGE, DeviceWallpaper(Landscape.COAST).tone)
        assertEquals(RippleTone.TEAL, DeviceWallpaper(Landscape.LAKE).tone)
        val coast = DeviceWallpaper(Landscape.COAST, RippleTone.TEAL)
        assertEquals(coast, decodeWallpaper(coast.encode()))
    }

    @Test fun fitRetainsThePreviousCropAndPhotoIdentity() {
        val photo = DeviceWallpaper(tone = RippleTone.ORANGE, photoId = UUID.randomUUID(),
            crop = WallpaperCrop(.31f, .57f, 2.4f, fit = true))
        assertEquals(photo, decodeWallpaper(photo.encode()))
        assertEquals(DeviceWallpaper(), decodeWallpaper("{"))
    }

    @Test fun dragStopsAtEdgesAndZoomAnchorsAtThePinchCenter() {
        val crop = WallpaperCrop()
        val wide = WallpaperCrop.SCREEN * 2
        assertEquals(WallpaperCrop(x = .25f), crop.adjust(wide, 1f, dx = 1f, dy = 1f))
        assertEquals(WallpaperCrop(y = .75f), crop.adjust(WallpaperCrop.SCREEN / 2, 1f, dx = 1f, dy = -1f))
        val zoomed = crop.adjust(WallpaperCrop.SCREEN, 2f, focusX = .25f, focusY = -.25f)
        assertEquals(WallpaperCrop(.625f, .375f, 2f), zoomed)
        assertEquals(crop, zoomed.adjust(WallpaperCrop.SCREEN, .5f))
    }

    @Test fun saturatedColorsOutweighNeutralAreas() {
        assertEquals(RippleTone.ORANGE, photoTone(intArrayOf(0xFFFFFF, 0xEEEEEE, 0xFF7846)))
        assertEquals(RippleTone.TEAL, photoTone(intArrayOf(0x25B3A8, 0xAAAAAC)))
        assertEquals(RippleTone.BLUE, photoTone(intArrayOf(0x4398ED, 0x888888)))
    }
}
