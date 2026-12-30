package com.winlin926.dshcarry.ui

import com.winlin926.dshcarry.model.ConnectionMode
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRoute
import com.winlin926.dshcarry.model.HostRouteType
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SessionSnapshotPolicyTest {
    @Test
    fun skipsOnlyAnIdenticalValidFrameForTheSameHostAndGeneration() {
        val meta = SnapshotMetadata(true, false, 1000)
        val pixels = byteArrayOf(1, 2)
        val saved = SavedFrame("host", 1, 960, 432, meta, pixels)
        fun matches(next: SnapshotMetadata = meta, host: String = "host", generation: Long = 1L,
                    digest: ByteArray = pixels.copyOf()) = saved.matches(host, generation, 960, 432, next, digest)
        assertTrue(matches(meta.copy(capturedAtMs = 2000)))
        assertFalse(matches(meta.copy(capturedAtMs = 1001 + SessionSnapshotPolicy.TTL_MS)))
        assertFalse(matches(meta.copy(themeDark = false)))
        assertFalse(matches(meta.copy(portrait = true)))
        assertFalse(matches(host = "other"))
        assertFalse(matches(generation = 2))
        assertFalse(matches(digest = byteArrayOf(1, 3)))
    }

    @Test
    fun validatesThemeOrientationAndTtlStrictly() {
        val now = 1_700_000_000_000L
        val fresh = SnapshotMetadata(themeDark = true, portrait = true, capturedAtMs = now - 60_000L)
        assertTrue(SessionSnapshotPolicy.isValid(fresh, expectedDark = true, expectedPortrait = true, nowMs = now))
        assertFalse(SessionSnapshotPolicy.isValid(fresh, expectedDark = false, expectedPortrait = true, nowMs = now))
        assertFalse(SessionSnapshotPolicy.isValid(fresh, expectedDark = true, expectedPortrait = false, nowMs = now))

        // Exact 24h boundary passes; 1ms past fails.
        val atBoundary = SnapshotMetadata(themeDark = false, portrait = true, capturedAtMs = now - SessionSnapshotPolicy.TTL_MS)
        assertTrue(SessionSnapshotPolicy.isValid(atBoundary, expectedDark = false, expectedPortrait = true, nowMs = now))
        val expired = SnapshotMetadata(themeDark = false, portrait = true, capturedAtMs = now - SessionSnapshotPolicy.TTL_MS - 1L)
        assertFalse(SessionSnapshotPolicy.isValid(expired, expectedDark = false, expectedPortrait = true, nowMs = now))

        // Non-positive or far-future timestamps are rejected.
        assertFalse(SessionSnapshotPolicy.isValid(SnapshotMetadata(false, true, 0L), false, true, now))
        assertFalse(
            SessionSnapshotPolicy.isValid(
                SnapshotMetadata(false, true, now + SessionSnapshotPolicy.MAX_FUTURE_SKEW_MS + 1L),
                false,
                true,
                now,
            ),
        )
    }

    @Test
    fun scalesFramesToMaxRatioAndMaxEdgeSafely() {
        assertEquals(432 to 960, SessionSnapshotPolicy.targetDimensions(1080, 2400))
        assertEquals(600 to 720, SessionSnapshotPolicy.targetDimensions(1000, 1200))
        assertEquals(0 to 0, SessionSnapshotPolicy.targetDimensions(0, 1000))
        assertEquals(0 to 0, SessionSnapshotPolicy.targetDimensions(1000, -10))
    }

    @Test
    fun controllerTimingBudgetsMatchSpecification() {
        assertEquals(280L, SessionSnapshotController.SNAPSHOT_LOAD_CAP_MS)
        assertEquals(5_000L, SessionSnapshotController.SNAPSHOT_SAFETY_MS)
        assertEquals(150, SessionSnapshotController.SNAPSHOT_FADE_MS)
    }

    @Test
    fun safeFileNamesAreDeterministicAndTraversalProof() {
        val a = SessionSnapshotPolicy.safeFileName("../../etc/passwd")
        val b = SessionSnapshotPolicy.safeFileName("../../etc/passwd")
        val c = SessionSnapshotPolicy.safeFileName("host-2")
        assertEquals(a, b)
        assertNotEquals(a, c)
        assertTrue(a.matches(Regex("^[0-9a-f]{32}\\.bin$")))
    }

    @Test
    fun payloadRoundTripsAndRejectsCorruptFrames() {
        val meta = SnapshotMetadata(themeDark = true, portrait = false, capturedAtMs = 1_700_000_000_000L)
        val image = byteArrayOf(0x52, 0x49, 0x46, 0x46, 0x01, 0x02, 0x03)
        val encoded = SessionSnapshotPolicy.encodePayload(meta, image)
        val decoded = SessionSnapshotPolicy.decodePayload(encoded)
        assertNotNull(decoded)
        assertEquals(meta, decoded!!.first)
        assertArrayEquals(image, decoded.second)

        assertNull(SessionSnapshotPolicy.decodePayload(byteArrayOf()))
        assertNull(SessionSnapshotPolicy.decodePayload(byteArrayOf(0, 0, 0, 1, 0)))
        assertNull(SessionSnapshotPolicy.decodePayload(byteArrayOf(0, 0, 0, 2, '{'.code.toByte(), '}'.code.toByte(), 1)))
    }

    @Test
    fun offlineCheckpointRestoreAllowsSameNonRevokedCanonicalHttpsOriginOnly() {
        val pub = "https://pc.example.com"
        val lan = "http://192.168.1.10:43128"
        val gateway = HostRecord(
            id = "h1",
            name = "Desktop",
            origin = pub,
            kind = HostRecord.KIND_GATEWAY,
            fingerprint = "fp-1",
            routes = listOf(HostRoute(HostRouteType.PUBLIC, pub), HostRoute(HostRouteType.LAN, lan)),
        )
        assertTrue(SessionCheckpoint.canRestoreLocally(gateway, pub, hostRevoked = false, originRevoked = false))
        assertFalse(SessionCheckpoint.canRestoreLocally(gateway, lan, hostRevoked = false, originRevoked = false))
        assertFalse(SessionCheckpoint.canRestoreLocally(gateway, pub, hostRevoked = true, originRevoked = false))
        assertFalse(SessionCheckpoint.canRestoreLocally(gateway, pub, hostRevoked = false, originRevoked = true))
        assertFalse(
            SessionCheckpoint.canRestoreLocally(
                gateway.copy(mode = ConnectionMode.LAN_ONLY),
                pub,
                hostRevoked = false,
                originRevoked = false,
            ),
        )

        val relay = HostRecord(
            id = "h2",
            name = "Relay PC",
            origin = "https://relay.example.com",
            kind = HostRecord.KIND_SERVICE,
            fingerprint = "relay-fp",
            computerFingerprint = null,
        )
        assertFalse(SessionCheckpoint.canRestoreLocally(relay, relay.origin, hostRevoked = false, originRevoked = false))
        assertTrue(
            SessionCheckpoint.canRestoreLocally(
                relay.copy(computerFingerprint = "pc-fp"),
                relay.origin,
                hostRevoked = false,
                originRevoked = false,
            ),
        )
    }
}
