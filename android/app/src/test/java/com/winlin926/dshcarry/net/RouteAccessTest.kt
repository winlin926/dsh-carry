package com.winlin926.dshcarry.net

import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRoute
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.engine.TimingFields
import com.winlin926.dshcarry.net.RouteAccess.AuthCheckResult
import org.junit.Assert.*
import org.junit.Test

class RouteAccessTest {
    private val lan = "http://192.168.1.10:1234"
    private val tls = "https://lan.example.org"
    private val host = HostRecord("1", "Test", "https://test.example.org", "gateway", "ABC",
        routes = listOf(HostRoute(HostRouteType.LAN, lan), HostRoute(HostRouteType.LAN, tls)))

    @Test fun httpNeedsIndependentAccessAndNeverGetsPublicCredentials() {
        assertTrue(RouteAccess.candidate(host, lan, null))
        // Discovery-declared LAN route is authorized through its own independent credential.
        assertTrue(RouteAccess.candidate(host, lan, host.copy(origin = lan, fingerprint = "OTHER")))
        assertTrue(RouteAccess.candidate(host, lan, host.copy(origin = lan)))
        assertFalse(RouteAccess.candidate(host, "http://192.168.9.99:1234", null))
        val relayTarget = "https://relay.example.org"
        assertFalse(RouteAccess.candidate(host, relayTarget, host.copy(origin = relayTarget, fingerprint = "OTHER")))
        assertFalse(RouteAccess.mayMirror(host, lan))
        assertTrue(RouteAccess.mayMirror(host, tls))
        assertFalse(RouteAccess.mayMirror(host.copy(kind = "service"), tls))
        assertNull(RouteAccess.credential("dsh_session=test", false))
        assertNull(RouteAccess.credential("dsh_rc=test", true))
        assertEquals("dsh_rc=local", RouteAccess.credential("other=1; dsh_rc=local", false))
    }

    @Test fun silentlyIssuesIndependentLanCredentialFromPublicSessionAndDegradesOnOldHosts() {
        val public = "https://test.example.org"
        val lan = "http://192.168.1.10:1234"
        val issued = "11111111-2222-3333-4444-555555555555.abcdefghijklmnopqrstuvwxyz0123456789"
        val publicCookie = "dsh_rc=aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.abcdefghijklmnopqrstuvwxyz0123456789"
        val cookieJar = mutableMapOf(public to publicCookie)
        val written = mutableListOf<Pair<String, String>>()
        val record = HostRecord("1", "Test", public, "gateway", "ABC", routes = listOf(HostRoute(HostRouteType.LAN, lan)))

        val result = RouteAccess.authorize(
            record, lan, null,
            cookies = { cookieJar[it] },
            mirror = { _, _ -> error("plaintext mirror forbidden") },
            advertised = { _, _ -> true },
            check = { _, value -> if (value == "dsh_rc=$issued") AuthCheckResult.AUTHORIZED else AuthCheckResult.UNAUTHORIZED },
            setOriginCookie = { origin, credential, _ -> written.add(origin to credential); true },
            requestLan = { _, _, header ->
                assertEquals(publicCookie, header)
                issued
            },
        )
        assertEquals(AuthCheckResult.AUTHORIZED, result)
        assertEquals(listOf(lan to issued), written)

        // Old host without /rc/lan-credential degrades silently without writing any HTTP cookie.
        written.clear()
        val legacy = RouteAccess.authorize(
            record, lan, null,
            cookies = { cookieJar[it] },
            mirror = { _, _ -> error("plaintext mirror forbidden") },
            advertised = { _, _ -> true },
            check = { _, _ -> AuthCheckResult.UNAUTHORIZED },
            setOriginCookie = { origin, credential, _ -> written.add(origin to credential); true },
            requestLan = { _, _, _ -> null },
        )
        assertEquals(AuthCheckResult.UNAUTHORIZED, legacy)
        assertTrue(written.isEmpty())
    }

    @Test fun bootstrapKeyStoreDegradesSafelyWithoutAndroidKeyStore() {
        assertEquals("", BootstrapKeyStore.getOrCreatePublicKeySpkiBase64("https://dsh.example.com"))
        assertFalse(BootstrapKeyStore.hasPendingKey("https://dsh.example.com"))
        assertNull(BootstrapKeyStore.signRedemption("https://dsh.example.com", "fp", "device-1", 1L, "nonce"))
        BootstrapKeyStore.clear("https://dsh.example.com")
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
