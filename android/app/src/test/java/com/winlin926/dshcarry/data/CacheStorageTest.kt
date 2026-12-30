package com.winlin926.dshcarry.data

import com.winlin926.dshcarry.model.ConnectionMode
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRoute
import com.winlin926.dshcarry.model.HostRouteType
import org.junit.Assert.assertEquals
import java.io.IOException
import org.junit.Assert.assertThrows
import org.junit.Test

class CacheStorageTest {

    private val lan = HostRoute(HostRouteType.LAN, "http://192.168.1.5:1234")
    private val relay = HostRoute(HostRouteType.SELF_HOSTED, "https://shared.example")
    private val a = HostRecord("a", "PC", "https://pc.example:8001", HostRecord.KIND_GATEWAY,
        routes = listOf(lan, relay), mode = ConnectionMode.PUBLIC_ONLY)
    private val b = a.copy(id = "b", origin = "https://pc.example:8002", routes = listOf(relay))
    private val hosts = listOf(a, b)
    private val history = "http://192.168.1.5:1233"
    private val owners = CacheOwnership(hosts).owners(setOf(a.origin, history))
    private val usage = CacheUsage(owners.zip(listOf(CacheSize(10, 20, 3), CacheSize(40, 50, 6), CacheSize(7, 8))).toMap())

    @Test
    fun singleComputerKeepsOtherPortsSharedRelayAndFormerAddresses() {
        val (first, second, shared) = owners
        val selection = CacheSelection(first, setOf(CacheKind.OFFLINE))
        val selected = usage.selected(selection, hosts)
        assertEquals(setOf(a.origin, lan.origin), selected.flatMap { it.origins }.toSet())
        assertEquals(setOf(b.origin), second.origins)
        assertEquals(setOf(relay.origin, history), shared.origins)
        val after = usage.remaining(selected, selection.kinds)
        assertEquals(CacheSize(10, 0, 3), after.size(first))
        assertEquals(usage.size(second), after.size(second))
        assertEquals(usage.size(shared), after.size(shared))
        assertEquals(CacheSize(57, 58, 9), after.totals)
    }

    @Test
    fun allWebIncludesSharedButPreservesOfflineChatsAndPreviews() {
        val selection = CacheSelection(null, setOf(CacheKind.WEB))
        val after = usage.remaining(usage.selected(selection, hosts), selection.kinds)
        assertEquals(CacheSize(0, 78, 9), after.totals)
        assertEquals(usage.origins, after.origins)
    }

    @Test
    fun refusesStaleSelectionWhenAnotherComputerNowUsesTheAddress() {
        val selection = CacheSelection(owners.first(), setOf(CacheKind.WEB))
        assertThrows(IOException::class.java) {
            usage.selected(selection, listOf(a, b.copy(routes = listOf(lan, relay))))
        }
    }
}
