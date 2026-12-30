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
        assertNotNull(RouteAccess.candidate(host, lan, null))
        // Discovery-declared LAN route is authorized through its own independent credential.
        assertNull(RouteAccess.candidate(host, lan, host.copy(id = "other", origin = lan, fingerprint = "OTHER")))
        assertNotNull(RouteAccess.candidate(host, lan, host.copy(origin = lan)))
        assertNull(RouteAccess.candidate(host, "http://192.168.9.99:1234", null))
        val relayTarget = "https://relay.example.org"
        assertNull(RouteAccess.candidate(host, relayTarget, host.copy(origin = relayTarget, fingerprint = "OTHER")))
        assertNull(RouteAccess.credential("dsh_session=test", false))
        assertNull(RouteAccess.credential("dsh_rc=test", true))
        assertEquals("dsh_rc=local", RouteAccess.credential("other=1; dsh_rc=local", false))
    }

    @Test fun pairingNeedsTheScannedComputerEvenOnAMultiHostRelay() {
        val link = HostUrlPolicy.parsePairingUrl("https://relay.example/pair#v=1&ticket=test&key=YWJj")!!
        assertEquals("ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0", link.relayHostId)
        assertFalse(RouteAccess.pairedEntry(link, "dsh_rc=wrong"))
        val gateway = HostUrlPolicy.parsePairingUrl("https://pc.example/pair#pair=test")!!
        assertFalse(RouteAccess.pairedEntry(gateway, "dsh_session=wrong"))
    }

    @Test fun preparedGrantNeedsFreshOriginProofAndNoPublicRequest() {
        val credential = "device123." + "b".repeat(43)
        val nonce = "a".repeat(32)
        val proof = "nl4EwuK-20MyRTr7lZs3dDBDw9Y8a-TURzxgiGlzypQ"
        for (origin in listOf(lan, tls)) {
            val written = mutableListOf<String>()
            val prepared = RouteAccess.prepare(host.copy(computerFingerprint = "ABC"), origin, null,
                cookies = { error("no public cookie lookup") }, grant = { _, _ -> credential },
                verify = { target, value -> LanGrants.matches(value, target, nonce, proof) },
                check = { _, _ -> error("do not transmit a cookie for proof") },
                setOriginCookie = { _, value, _ -> written.add(value); true })
            assertTrue("the parallel check must not change cookies", written.isEmpty())
            assertEquals(if (origin == lan) AuthCheckResult.AUTHORIZED else AuthCheckResult.UNAUTHORIZED, prepared.activate())
            assertEquals(if (origin == lan) listOf(credential) else emptyList(), written)
        }
        assertFalse(LanGrants.matches(credential, lan, "c".repeat(32), proof))
    }

    @Test fun legacyHostsKeepIndependentLocalCookiesButNeverCopyPrimaryAccess() {
        for (local in listOf(null, "dsh_rc=public", "dsh_rc=independent")) {
            val result = RouteAccess.prepare(host, lan, null,
                cookies = { if (it == lan) local else "dsh_rc=public" }, grant = { _, _ -> null },
                check = { _, value -> assertEquals("dsh_rc=independent", value); AuthCheckResult.AUTHORIZED },
                setOriginCookie = { _, _, _ -> error("no credential copy") }).activate()
            assertEquals(local == "dsh_rc=independent", result == AuthCheckResult.AUTHORIZED)
        }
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
