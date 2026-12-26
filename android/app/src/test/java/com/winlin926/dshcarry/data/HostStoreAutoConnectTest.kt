package com.winlin926.dshcarry.data

import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRoute
import com.winlin926.dshcarry.model.HostRouteType
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HostStoreAutoConnectTest {
    @Test
    fun unsetPreferenceDefaultsOnOnlyForSingleSavedHost() {
        assertFalse(HostStore.resolveAutoConnect(null, 0))
        assertTrue(HostStore.resolveAutoConnect(null, 1))
        assertFalse(HostStore.resolveAutoConnect(null, 2))
        assertFalse(HostStore.resolveAutoConnect(null, 5))
    }

    @Test
    fun explicitOffIsPermanentlyHonoredEvenWithSingleHost() {
        assertFalse(HostStore.resolveAutoConnect(false, 0))
        assertFalse(HostStore.resolveAutoConnect(false, 1))
        assertFalse(HostStore.resolveAutoConnect(false, 3))
    }

    @Test
    fun explicitOnIsPermanentlyHonoredRegardlessOfHostCount() {
        assertTrue(HostStore.resolveAutoConnect(true, 0))
        assertTrue(HostStore.resolveAutoConnect(true, 1))
        assertTrue(HostStore.resolveAutoConnect(true, 4))
    }

    @Test
    fun deleteCleanupCoversAllRoutesAndStopsNotificationsOnlyForDeletedHost() {
        val pub = "https://pc.example.com"
        val lan1 = "http://192.168.1.10:43128"
        val lan2 = "https://lan.example.com"
        val removed = HostRecord(
            id = "h1",
            name = "Home PC",
            origin = pub,
            kind = HostRecord.KIND_GATEWAY,
            fingerprint = "fp1",
            routes = listOf(
                HostRoute(HostRouteType.PUBLIC, pub),
                HostRoute(HostRouteType.LAN, lan1),
                HostRoute(HostRouteType.LAN, lan2),
            ),
            preferredRouteOrigin = lan2,
        )
        val other = HostRecord(
            id = "h2",
            name = "Work PC",
            origin = "https://work.example.com",
            kind = HostRecord.KIND_GATEWAY,
            fingerprint = "fp2",
            routes = listOf(HostRoute(HostRouteType.PUBLIC, "https://work.example.com")),
        )

        val cleanup = HostStore.originsToCleanupOnDelete(removed, listOf(other))
        assertEquals(setOf(pub, lan1, lan2), cleanup)

        assertTrue(HostStore.shouldStopNotificationsOnDelete(pub, cleanup))
        assertTrue(HostStore.shouldStopNotificationsOnDelete(lan1, cleanup))
        assertFalse(HostStore.shouldStopNotificationsOnDelete(other.origin, cleanup))
        assertFalse(HostStore.shouldStopNotificationsOnDelete(null, cleanup))
    }

    @Test
    fun successfulRecoveryOrRePairingClearsRevokedMarkersForEveryHostRoute() {
        val pub = "https://pc.example.com"
        val lanHttp = "http://192.168.1.10:43128"
        val lanTls = "https://lan.example.com"
        val record = HostRecord(
            id = "h1",
            name = "Home PC",
            origin = pub,
            kind = HostRecord.KIND_GATEWAY,
            fingerprint = "fp1",
            routes = listOf(
                HostRoute(HostRouteType.PUBLIC, pub),
                HostRoute(HostRouteType.LAN, lanHttp),
                HostRoute(HostRouteType.LAN, lanTls),
            ),
        )
        // Re-pairing via the public origin also clears the old revoked LAN mirror marker.
        assertEquals(setOf(pub, lanHttp, lanTls), HostStore.revokedOriginsToClear(pub, record))
        assertEquals(setOf(pub, lanHttp, lanTls), HostStore.revokedOriginsToClear(lanHttp, record))
        assertEquals(setOf(lanHttp), HostStore.revokedOriginsToClear(lanHttp, null))
        assertEquals(setOf(lanHttp), HostStore.revokedOriginsToClear("$lanHttp/", null))
        assertEquals(emptySet<String>(), HostStore.revokedOriginsToClear("not an origin", null))
    }
}
