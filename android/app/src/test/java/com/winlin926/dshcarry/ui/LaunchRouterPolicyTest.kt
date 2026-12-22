package com.winlin926.dshcarry.ui

import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRoute
import com.winlin926.dshcarry.model.HostRouteType
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class LaunchRouterPolicyTest {
    @Test
    fun autoConnectRoutesOnlyWhenEnabledAndALastHostExists() {
        assertEquals("https://dsh.example", LaunchRouterPolicy.autoConnectOrigin(true, "https://dsh.example"))
        assertEquals("https://dsh.example", LaunchRouterPolicy.autoConnectOrigin(true, "  https://dsh.example  "))
        assertNull(LaunchRouterPolicy.autoConnectOrigin(true, "https://dsh.example", stayOnHostList = true))
        assertNull(LaunchRouterPolicy.autoConnectOrigin(false, "https://dsh.example"))
        assertNull(LaunchRouterPolicy.autoConnectOrigin(true, null))
        assertNull(LaunchRouterPolicy.autoConnectOrigin(true, "   "))
    }

    @Test
    fun lanFastEntryIsOnlySelectedOnWifiWithARememberedLanRoute() {
        val public = "https://dsh.example"
        val lan = "http://192.168.8.176:43128"
        val record = HostRecord(
            id = "h1",
            name = "desktop",
            origin = public,
            kind = HostRecord.KIND_GATEWAY,
            routes = listOf(HostRoute(HostRouteType.PUBLIC, public), HostRoute(HostRouteType.LAN, lan)),
        )
        assertEquals(lan, LanEntryPolicy.select(record, public, "wifi"))
        assertNull(LanEntryPolicy.select(record, public, "cellular"))
        assertNull(LanEntryPolicy.select(record, public, "ethernet"))
        assertNull(LanEntryPolicy.select(record, public, "wifi", pairingLaunch = true))
        assertNull(LanEntryPolicy.select(record, lan, "wifi"))
        assertNull(LanEntryPolicy.select(record, "https://other.example", "wifi"))
        assertNull(LanEntryPolicy.select(record.copy(routes = listOf(HostRoute(HostRouteType.PUBLIC, public))), public, "wifi"))
    }
}
