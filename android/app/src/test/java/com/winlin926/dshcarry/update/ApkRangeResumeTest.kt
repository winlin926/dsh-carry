package com.winlin926.dshcarry.update

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ApkRangeResumeTest {
    @Test
    fun acceptsValid206PartialContentMatchingRequestedOffsetAndTotalSize() {
        val decision = HttpRangePolicy.decide(
            statusCode = 206,
            requestedOffset = 10_000L,
            expectedTotalSize = 25_000L,
            contentRangeHeader = "bytes 10000-24999/25000",
            declaredContentLength = 15_000L,
        )
        assertNotNull(decision)
        assertTrue(decision!!.append)
        assertEquals(10_000L, decision.startOffset)
        assertEquals(15_000L, decision.expectedRemainingBytes)
    }

    @Test
    fun fallsBackToCleanRestartWhenServerIgnoresRangeAndReturns200() {
        val decision = HttpRangePolicy.decide(
            statusCode = 200,
            requestedOffset = 10_000L,
            expectedTotalSize = 25_000L,
            contentRangeHeader = null,
            declaredContentLength = 25_000L,
        )
        assertNotNull(decision)
        assertFalse(decision!!.append)
        assertEquals(0L, decision.startOffset)
        assertEquals(25_000L, decision.expectedRemainingBytes)
    }

    @Test
    fun rejectsMismatched206StartEndTotalOrContentLength() {
        assertNull(
            HttpRangePolicy.decide(
                statusCode = 206,
                requestedOffset = 10_000L,
                expectedTotalSize = 25_000L,
                contentRangeHeader = "bytes 9000-24999/25000",
                declaredContentLength = 16_000L,
            ),
        )
        assertNull(
            HttpRangePolicy.decide(
                statusCode = 206,
                requestedOffset = 10_000L,
                expectedTotalSize = 25_000L,
                contentRangeHeader = "bytes 10000-24999/99999",
                declaredContentLength = 15_000L,
            ),
        )
        assertNull(
            HttpRangePolicy.decide(
                statusCode = 206,
                requestedOffset = 10_000L,
                expectedTotalSize = 25_000L,
                contentRangeHeader = "bytes 10000-24999/25000",
                declaredContentLength = 14_000L,
            ),
        )
        assertNull(
            HttpRangePolicy.decide(
                statusCode = 206,
                requestedOffset = 0L,
                expectedTotalSize = 25_000L,
                contentRangeHeader = "bytes 0-24999/25000",
                declaredContentLength = 25_000L,
            ),
        )
    }
}
