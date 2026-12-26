package com.winlin926.dshcarry.net

import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRoute
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.engine.TimingFields
import org.junit.Assert.*
import org.junit.Test

class RouteAccessTest {
    private val lan = "http://192.168.1.10:1234"
    private val tls = "https://lan.example.org"
    private val host = HostRecord("1", "Test", "https://test.example.org", "gateway", "ABC",
        routes = listOf(HostRoute(HostRouteType.LAN, lan), HostRoute(HostRouteType.LAN, tls)))

    @Test fun httpNeedsIndependentAccessAndNeverGetsPublicCredentials() {
        assertFalse(RouteAccess.candidate(host, lan, null))
        assertFalse(RouteAccess.candidate(host, lan, host.copy(origin = lan, fingerprint = "OTHER")))
        assertTrue(RouteAccess.candidate(host, lan, host.copy(origin = lan)))
        assertFalse(RouteAccess.mayMirror(host, lan))
        assertTrue(RouteAccess.mayMirror(host, tls))
        assertFalse(RouteAccess.mayMirror(host.copy(kind = "service"), tls))
        assertNull(RouteAccess.credential("dsh_session=test", false))
        assertNull(RouteAccess.credential("dsh_rc=test", true))
        assertEquals("dsh_rc=local", RouteAccess.credential("other=1; dsh_rc=local", false))
    }

    @Test fun timingRejectsSecretsAndUnknownFieldsBeforeBothOutputs() {
        for (value in listOf("#pair=SECRET", "#v=1&ticket=SECRET&key=SECRET", "Bearer SECRET", "/rc/app-download/SECRET")) {
            for (key in listOf("url", "label", "reason", "route", "token")) assertFalse(TimingFields.allowed(key, value))
        }
        assertFalse(TimingFields.allowedEvent("web_untrusted"))
        assertTrue(TimingFields.allowed("route", "lan"))
        assertTrue(TimingFields.allowed("pageMs", 5))
        assertTrue(TimingFields.allowed("physical", "cellular"))
        assertTrue(TimingFields.allowed("vpn", true))
        assertTrue(TimingFields.allowed("candidates", 3))
        assertTrue(TimingFields.allowed("lossless", true))
        assertTrue(TimingFields.allowed("lanReachable", false))
    }
}
