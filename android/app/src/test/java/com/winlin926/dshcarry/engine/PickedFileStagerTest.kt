package com.winlin926.dshcarry.engine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PickedFileStagerTest {
    @Test
    fun equalDisplayNamesHaveIndependentContents() {
        val batch = java.nio.file.Files.createTempDirectory("picked").toFile()
        try {
            val first = requireNotNull(PickedFileStager.stagingFile(batch, "photo.png"))
            val second = requireNotNull(PickedFileStager.stagingFile(batch, "photo.png"))
            first.writeText("blue")
            second.writeText("white")
            assertEquals("blue", first.readText())
            assertEquals("white", second.readText())
            assertEquals(first.name, second.name)
        } finally {
            batch.deleteRecursively()
        }
    }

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

    @Test
    fun cacheClearingPreservesExactPickedFilesDirectoryName() {
        assertEquals("picked-files", PickedFileStager.STAGING_DIR)
        assertTrue(PickedFileStager.STAGING_DIR in CachePreservationPolicy.PRESERVED_CACHE_DIRS)
    }
}
