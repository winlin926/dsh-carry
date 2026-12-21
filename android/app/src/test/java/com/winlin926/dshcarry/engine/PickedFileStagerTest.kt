package com.winlin926.dshcarry.engine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PickedFileStagerTest {
    @Test
    fun keepsOrdinaryGalleryNameAndExtension() {
        assertEquals(
            "Screenshot_20261221_231450_com_winlin926_dshcarry.jpg",
            PickedFileStager.sanitizeFileName("Screenshot_20261221_231450_com_winlin926_dshcarry.jpg"),
        )
        assertEquals("审批截图 2026.png", PickedFileStager.sanitizeFileName(" 审批截图 2026.png "))
    }

    @Test
    fun stripsUnsafePathAndControlCharacters() {
        val sanitized = PickedFileStager.sanitizeFileName("../DCIM\\周五\n照片.jpg")
        assertEquals("_DCIM_周五_照片.jpg", sanitized)
        assertFalse(sanitized.contains('/'))
        assertFalse(sanitized.contains('\\'))
        assertFalse(sanitized.any { it.isISOControl() })
    }

    @Test
    fun blankNamesGetFallbackAndLongNamesKeepExtension() {
        assertEquals("picked-file", PickedFileStager.sanitizeFileName(" \n "))
        val longName = "照".repeat(120) + ".jpeg"
        val sanitized = PickedFileStager.sanitizeFileName(longName)
        assertEquals(80, sanitized.length)
        assertTrue(sanitized.endsWith(".jpeg"))
    }
}
