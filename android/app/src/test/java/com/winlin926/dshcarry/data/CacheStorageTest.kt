package com.winlin926.dshcarry.data

import com.winlin926.dshcarry.model.ConnectionMode
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRoute
import com.winlin926.dshcarry.model.HostRouteType
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CacheStorageTest {
    private fun host(
        id: String,
        name: String,
        origin: String,
        routes: List<HostRoute>,
        mode: ConnectionMode = ConnectionMode.AUTO,
    ) = HostRecord(
        id = id,
        name = name,
        origin = origin,
        kind = HostRecord.KIND_GATEWAY,
        routes = routes,
        mode = mode,
    )

    @Test
    fun isolatesDistinctPortsAndGroupsSharedRelayAndFormerOriginsUnderShared() {
        val pcA = host(
            id = "a",
            name = "Work PC",
            origin = "http://192.168.1.5:43128",
            routes = listOf(
                HostRoute(HostRouteType.LAN, "http://192.168.1.5:43128"),
                HostRoute(HostRouteType.PUBLIC, "https://relay.example"),
            ),
            mode = ConnectionMode.LAN_ONLY,
        )
        val pcB = host(
            id = "b",
            name = "Home PC",
            origin = "http://192.168.1.5:43129",
            routes = listOf(
                HostRoute(HostRouteType.LAN, "http://192.168.1.5:43129"),
                HostRoute(HostRouteType.PUBLIC, "https://relay.example"),
            ),
        )

        val owners = cacheOwners(
            hosts = listOf(pcA, pcB),
            storedOrigins = setOf("http://192.168.1.99:43128", "http://192.168.1.5:43128"),
        )
        val ownerA = owners.first { it.id == "a" }
        val ownerB = owners.first { it.id == "b" }
        val shared = owners.first { it.shared }

        assertEquals(setOf("http://192.168.1.5:43128"), ownerA.origins)
        assertEquals(setOf("http://192.168.1.5:43129"), ownerB.origins)
        assertEquals(setOf("https://relay.example", "http://192.168.1.99:43128"), shared.origins)
    }

    @Test
    fun clearingSingleComputerPreservesOtherComputersAndSharedUsage() {
        val ownerA = CacheOwner("a", "Work PC", setOf("http://192.168.1.5:43128"))
        val ownerB = CacheOwner("b", "Home PC", setOf("http://192.168.1.5:43129"))
        val shared = CacheOwner(null, null, setOf("https://relay.example"))

        val usage = CacheUsage(
            linkedMapOf(
                ownerA to CacheSize(web = 100, offline = 200, preview = 30),
                ownerB to CacheSize(web = 400, offline = 500, preview = 60),
                shared to CacheSize(web = 700, offline = 800, preview = 0),
            ),
        )
        assertEquals(CacheSize(web = 1200, offline = 1500, preview = 90), usage.totals)

        val afterClearAOffline = CacheSelection(ownerA, setOf(CacheKind.OFFLINE)).remaining(usage)
        assertEquals(CacheSize(web = 100, offline = 0, preview = 30), afterClearAOffline.size(ownerA))
        assertEquals(CacheSize(web = 400, offline = 500, preview = 60), afterClearAOffline.size(ownerB))
        assertEquals(CacheSize(web = 700, offline = 800, preview = 0), afterClearAOffline.size(shared))
        assertEquals(2590L, afterClearAOffline.totals.total)

        val afterClearAllWeb = CacheSelection(null, setOf(CacheKind.WEB)).remaining(afterClearAOffline)
        assertEquals(0L, afterClearAllWeb.totals.web)
        assertEquals(1300L, afterClearAllWeb.totals.offline)
        assertEquals(90L, afterClearAllWeb.totals.preview)
        assertTrue(afterClearAllWeb.origins.containsAll(setOf("http://192.168.1.5:43128", "http://192.168.1.5:43129", "https://relay.example")))
    }
}
