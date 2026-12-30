package com.winlin926.dshcarry.net

import com.winlin926.dshcarry.model.ConnectionMode
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRoute
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.model.RouteHealth
import com.winlin926.dshcarry.model.RouteProbe
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class RouteSamplesTest {
    private val entry = "https://host.example"
    private val lan = "http://192.168.1.10:3456"
    private val host = HostRecord("a", "Office", entry, HostRecord.KIND_GATEWAY, "pc",
        routes = listOf(HostRoute(HostRouteType.LAN, lan)))
    private var now = 100L
    private val samples = RouteSamples { now }.apply { onNetwork(1) }

    @Test fun sessionReadingSupersedesDiscoveryWithoutExtendingItsLifetimeOnRead() {
        samples.record(host, lan, RouteProbe(RouteHealth.ONLINE, 194, "pc"))
        samples.recordEntry(host, lan, 35)
        now += 9_999
        assertEquals(35L, samples.read(host.copy(name = "renamed"), lan)?.probe?.latencyMs)
        assertNull(samples.read(host, entry))
        assertNull(samples.read(host.copy(mode = ConnectionMode.PUBLIC_ONLY), lan))
        assertNull(samples.read(host.copy(routes = listOf(HostRoute(HostRouteType.PUBLIC, lan))), lan))
        assertNull(samples.read(host.copy(fingerprint = "other"), lan))
        assertNull(samples.read(host.copy(id = "new-pairing"), lan))
        now++
        assertNull(samples.read(host, lan))
    }

    @Test fun aDifferentWifiOrForcedRefreshDropsPreviousResultsEvenIfTheProbeFails() {
        samples.recordEntry(host, lan, 35)
        samples.onNetwork(2)
        assertNull(samples.read(host, lan))
        samples.recordEntry(host, lan, 55)
        samples.forget(lan)
        samples.record(host, lan, RouteProbe(RouteHealth.OFFLINE))
        assertNull(samples.read(host, lan))
        samples.record(host, lan, RouteProbe(RouteHealth.ONLINE, 1, "other"))
        assertNull(samples.read(host, lan))
        samples.recordEntry(host, lan, 7)
        samples.invalidateHost(host.id)
        assertNull(samples.read(host, lan))
        samples.onNetwork(null)
        samples.recordEntry(host, lan, 4)
        assertNull(samples.read(host, lan))
    }

    @Test fun relayNodeAndComputerHaveSeparateReadings() {
        val relay = host.copy(kind = HostRecord.KIND_SERVICE, fingerprint = "relay", computerFingerprint = "pc")
        samples.record(relay, entry, RouteProbe(RouteHealth.ONLINE, 19, "relay"))
        samples.recordEntry(relay, entry, 120)
        samples.recordEntry(relay, lan, 35)
        assertEquals(19L, samples.read(relay, entry)?.probe?.latencyMs)
        assertEquals("pc", samples.read(relay, lan)?.probe?.fingerprint)
    }
}
