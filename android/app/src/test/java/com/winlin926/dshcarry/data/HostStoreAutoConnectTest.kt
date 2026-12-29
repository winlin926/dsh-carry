package com.winlin926.dshcarry.data

import com.winlin926.dshcarry.model.ConnectionMode
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRoute
import com.winlin926.dshcarry.model.HostRouteType
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HostStoreAutoConnectTest {
    @Test
    fun damagedRecordsCannotBeMistakenForFirstUse() {
        assertEquals(emptyMap<String, HostRecord>(), decodeHosts(null))
        assertEquals(null, decodeHosts("["))
        assertEquals(null, decodeHosts("[{}]"))
        val origin = "https://pc.example.org"
        val saved = HostRecord("1", "Office", origin, HostRecord.KIND_GATEWAY, "fp", customName = true)
        assertEquals(saved, decodeHosts(encodeHosts(listOf(saved)))?.get(origin))
        assertTrue(saved.copy(name = "New name", lastUsedAt = 2).canResume(saved, origin))
        assertFalse(saved.copy(id = "repaired").canResume(saved, origin))
    }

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
        )
        val other = HostRecord(
            id = "h2",
            name = "Work PC",
            origin = "https://work.example.com",
            kind = HostRecord.KIND_GATEWAY,
            fingerprint = "fp2",
            routes = listOf(HostRoute(HostRouteType.PUBLIC, "https://work.example.com")),
        )

        val cleanup = HostStore.originsToCleanupOnDelete(removed, setOf(other.origin))
        assertEquals(setOf(pub, lan1, lan2), cleanup)
        assertEquals(setOf(lan2), HostStore.originsToCleanupOnDelete(removed, setOf(pub, lan1)))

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

    @Test
    fun discoveryKeepsIdentityPinnedUnlessExplicitPairingAllowsRebinding() {
        val pub = "https://pc.example.com"
        val lan = "http://192.168.1.10:43128"
        val existing = HostRecord(
            id = "h1",
            name = "Home PC",
            origin = pub,
            kind = HostRecord.KIND_GATEWAY,
            fingerprint = "fp1",
            computerFingerprint = "fp1",
            routes = listOf(HostRoute(HostRouteType.PUBLIC, pub), HostRoute(HostRouteType.LAN, lan)),
        )
        assertEquals(
            null,
            mergeDiscovery(existing, "Other", null, "fp2", listOf(HostRoute(HostRouteType.PUBLIC, pub)), null, null, false),
        )
        val rebound = mergeDiscovery(
            existing, "Home PC", null, "fp2", listOf(HostRoute(HostRouteType.PUBLIC, pub)), null, null, true,
        )
        assertEquals("fp2", rebound?.fingerprint)
        assertEquals(null, rebound?.computerFingerprint)
        assertEquals(listOf(HostRoute(HostRouteType.PUBLIC, pub)), rebound?.routes)
        assertEquals(
            "Renamed",
            mergeDiscovery(existing, "Renamed", null, "fp1", null, null, null, false)?.name,
        )
    }

    @Test
    fun modeChangeMigratesOrStopsDisallowedMonitoredNotificationOrigin() {
        val pub = "https://pc.example.com"
        val lan = "http://192.168.1.10:43128"
        val host = HostRecord(
            id = "h1",
            name = "Home PC",
            origin = pub,
            kind = HostRecord.KIND_GATEWAY,
            fingerprint = "fp1",
            routes = listOf(HostRoute(HostRouteType.PUBLIC, pub), HostRoute(HostRouteType.LAN, lan)),
        )
        val publicOnly = host.copy(mode = ConnectionMode.PUBLIC_ONLY)
        val lanOnly = host.copy(mode = ConnectionMode.LAN_ONLY)
        val publicHostLanOnly = host.copy(routes = listOf(HostRoute(HostRouteType.PUBLIC, pub)), mode = ConnectionMode.LAN_ONLY)

        assertEquals(HostStore.NotificationModeAction.Switch(pub), HostStore.notificationActionForModeChange(lan, publicOnly))
        assertEquals(HostStore.NotificationModeAction.Keep, HostStore.notificationActionForModeChange(pub, publicOnly))
        assertEquals(HostStore.NotificationModeAction.Switch(lan), HostStore.notificationActionForModeChange(pub, lanOnly))
        assertEquals(HostStore.NotificationModeAction.Stop, HostStore.notificationActionForModeChange(pub, publicHostLanOnly))
        assertEquals(HostStore.NotificationModeAction.Keep, HostStore.notificationActionForModeChange("https://other.example.com", publicOnly))
        assertEquals(HostStore.NotificationModeAction.Keep, HostStore.notificationActionForModeChange(null, publicOnly))
    }
}
