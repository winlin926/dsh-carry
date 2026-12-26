package com.winlin926.dshcarry.net

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HostUrlPolicyTest {

    @Test
    fun privateAndLoopbackHosts() {
        val privateHosts = listOf(
            "localhost", "LOCALHOST", "localhost.",
            "127.0.0.1", "127.0.0.2", "127.255.255.255",
            "10.0.0.0", "10.0.2.2", "10.255.255.255",
            "172.16.0.0", "172.20.1.1", "172.31.255.255",
            "192.168.0.0", "192.168.1.254",
            "100.64.0.0", "100.64.0.1", "100.127.255.255",
            "::1", "[::1]", "0:0:0:0:0:0:0:1",
            "printer.local", "my-host.local.",
        )
        for (host in privateHosts) {
            assertTrue("expected private/loopback: $host", HostUrlPolicy.isPrivateOrLoopbackHost(host))
        }
    }

    @Test
    fun publicAndBoundaryHostsAreNotPrivate() {
        val publicHosts = listOf(
            "172.15.255.255", "172.32.0.0",
            "100.63.255.255", "100.128.0.0",
            "192.169.0.1", "11.0.0.1", "126.255.255.255", "128.0.0.1",
            "::2", "2001:db8::1",
            "example.com", "evil.local.example.com", "notlocal",
            "127.1", "127.0.0.01", "127.0.0.256", "100.64.0.256", "172.16.0", "",
        )
        for (host in publicHosts) {
            assertFalse("expected non-private: $host", HostUrlPolicy.isPrivateOrLoopbackHost(host))
        }
    }

    @Test
    fun publicHttpIsAllowedAndNormalized() {
        assertEquals("http://example.com", HostUrlPolicy.normalizeHostOrigin("http://example.com"))
        assertEquals("http://example.com:8080", HostUrlPolicy.normalizeHostOrigin("http://example.com:8080/path"))
        assertEquals("http://8.8.8.8", HostUrlPolicy.normalizeHostOrigin("http://8.8.8.8"))
        assertEquals("http://100.128.0.1", HostUrlPolicy.normalizeHostOrigin("http://100.128.0.1"))
        assertEquals("http://172.32.0.1", HostUrlPolicy.normalizeHostOrigin("http://172.32.0.1"))
        assertEquals("http://[2001:db8::1]", HostUrlPolicy.normalizeHostOrigin("http://[2001:db8::1]"))
    }

    @Test
    fun publicHttpsIsAllowedAndNormalized() {
        assertEquals("https://example.com", HostUrlPolicy.normalizeHostOrigin("HTTPS://EXAMPLE.COM:443/path/to?x=1#frag"))
        assertEquals("https://example.com:8443", HostUrlPolicy.normalizeHostOrigin("https://Example.com:8443/a"))
        assertEquals("https://8.8.8.8", HostUrlPolicy.normalizeHostOrigin("https://8.8.8.8/"))
        assertEquals("https://host.local", HostUrlPolicy.normalizeHostOrigin("https://host.local:443/x"))
        assertEquals("https://100.128.0.1", HostUrlPolicy.normalizeHostOrigin("https://100.128.0.1"))
    }

    @Test
    fun privateHttpAndHttpsAreAllowedAndNormalized() {
        assertEquals("http://192.168.1.10:3000", HostUrlPolicy.normalizeHostOrigin("http://192.168.1.10:3000/foo?x=1#bar"))
        assertEquals("http://10.0.2.2:8080", HostUrlPolicy.normalizeHostOrigin("http://10.0.2.2:8080"))
        assertEquals("http://localhost:3000", HostUrlPolicy.normalizeHostOrigin("HTTP://LOCALHOST:3000/"))
        assertEquals("http://localhost", HostUrlPolicy.normalizeHostOrigin("http://localhost:80/x"))
        assertEquals("http://[::1]:3000", HostUrlPolicy.normalizeHostOrigin("http://[::1]:3000/x"))
        assertEquals("http://127.0.0.1", HostUrlPolicy.normalizeHostOrigin("http://127.0.0.1:80"))
        assertEquals("https://192.168.1.10", HostUrlPolicy.normalizeHostOrigin("https://192.168.1.10:443"))
        assertEquals("https://[::1]", HostUrlPolicy.normalizeHostOrigin("https://[0:0:0:0:0:0:0:1]:443/"))
    }

    @Test
    fun invalidOriginsAreRejected() {
        val invalid = listOf(
            "javascript:alert(1)", "file:///etc/passwd", "intent://example.com", "ftp://example.com",
            "example.com", "", "   ", "https://",
            "https://user:pass@example.com", "https://example.com:0", "https://example.com:65536",
            "https://example.com:abc", "https://example.com:/",
            "https://127.1", "https://2130706433", "https://-bad.example.com", "https://bad..example.com",
            "https://example.com/path with space",
        )
        for (raw in invalid) {
            assertNull("expected invalid origin: $raw", HostUrlPolicy.normalizeHostOrigin(raw))
        }
    }

    @Test
    fun pairingUrlWithPairFragment() {
        val link = HostUrlPolicy.parsePairingUrl("https://dsh.example.com/pair#pair=ticket-abc_123")
        assertEquals("https://dsh.example.com", link?.origin)
        assertEquals("https://dsh.example.com/pair#pair=ticket-abc_123", link?.url)

        val canonical = HostUrlPolicy.parsePairingUrl("  HTTPS://DSH.Example.com:443/pair#pair=abc  ")
        assertEquals("https://dsh.example.com", canonical?.origin)
        assertEquals("https://dsh.example.com/pair#pair=abc", canonical?.url)
    }

    @Test
    fun pairingUrlWithV1TicketAndKey() {
        val link = HostUrlPolicy.parsePairingUrl("https://relay.example.com/pair#v=1&ticket=tkt_123&key=spki_key-456")
        assertEquals("https://relay.example.com", link?.origin)
        assertEquals("https://relay.example.com/pair#v=1&ticket=tkt_123&key=spki_key-456", link?.url)

        val reordered = HostUrlPolicy.parsePairingUrl("https://relay.example.com/pair#key=k&ticket=t&v=1")
        assertEquals("https://relay.example.com", reordered?.origin)
        assertEquals("https://relay.example.com/pair#key=k&ticket=t&v=1", reordered?.url)
    }

    @Test
    fun privateHttpPairingUrlsAreAllowed() {
        val pair = HostUrlPolicy.parsePairingUrl("http://10.0.2.2:8787/pair#pair=abc")
        assertEquals("http://10.0.2.2:8787", pair?.origin)
        assertEquals("http://10.0.2.2:8787/pair#pair=abc", pair?.url)

        val v1 = HostUrlPolicy.parsePairingUrl("http://192.168.1.5:3000/pair#v=1&ticket=t&key=k")
        assertEquals("http://192.168.1.5:3000", v1?.origin)
        assertEquals("http://192.168.1.5:3000/pair#v=1&ticket=t&key=k", v1?.url)

        assertEquals("http://localhost:3000", HostUrlPolicy.parsePairingUrl("http://localhost:3000/pair#pair=abc")?.origin)
        assertEquals("http://127.0.0.1:3000", HostUrlPolicy.parsePairingUrl("http://127.0.0.1:3000/pair#pair=abc")?.origin)
        assertEquals("http://[::1]:3000", HostUrlPolicy.parsePairingUrl("http://[::1]:3000/pair#pair=abc")?.origin)
    }

    @Test
    fun privateHttpsPairingUrlsAreAllowed() {
        val lan = HostUrlPolicy.parsePairingUrl("https://192.168.1.5:8443/pair#pair=abc")
        assertEquals("https://192.168.1.5:8443", lan?.origin)
        val local = HostUrlPolicy.parsePairingUrl("https://localhost:3000/pair#v=1&ticket=t&key=k")
        assertEquals("https://localhost:3000", local?.origin)
    }

    @Test
    fun publicHttpPairingUrlsAreAllowed() {
        assertEquals("http://example.com", HostUrlPolicy.parsePairingUrl("http://example.com/pair#pair=abc")?.origin)
        assertEquals("http://8.8.8.8", HostUrlPolicy.parsePairingUrl("http://8.8.8.8/pair#pair=abc")?.origin)
        assertEquals("http://100.128.0.1", HostUrlPolicy.parsePairingUrl("http://100.128.0.1/pair#pair=abc")?.origin)
        assertEquals(
            "http://relay.example.com/pair#v=1&ticket=t&key=k",
            HostUrlPolicy.parsePairingUrl("http://relay.example.com/pair#v=1&ticket=t&key=k")?.url,
        )
    }

    @Test
    fun pairingMissingOrEmptyParamsAreRejected() {
        val invalid = listOf(
            "https://example.com/pair",
            "https://example.com/pair#",
            "https://example.com/pair#pair=",
            "https://example.com/pair#pair",
            "https://example.com/pair#v=1&ticket=t",
            "https://example.com/pair#v=1&key=k",
            "https://example.com/pair#ticket=t&key=k",
            "https://example.com/pair#v=2&ticket=t&key=k",
            "https://example.com/pair#v=1&ticket=&key=k",
            "https://example.com/pair#v=1&ticket=t&key=",
            "https://example.com/pair#v=1&ticket=t&key=%20",
            "https://example.com/pair#pair=abc&pair=def",
            "https://example.com/pair#pair=abc&",
            "https://example.com/pair#v=1&ticket=t&key=k&key=k2",
        )
        for (raw in invalid) {
            assertNull("expected invalid pairing URL: $raw", HostUrlPolicy.parsePairingUrl(raw))
        }
    }

    @Test
    fun pairingWrongPathOrQueryIsRejected() {
        val invalid = listOf(
            "https://example.com/",
            "https://example.com/pairing#pair=abc",
            "https://example.com/pair/#pair=abc",
            "https://example.com/foo/pair#pair=abc",
            "https://example.com/pair/extra#pair=abc",
            "https://example.com/pair?x=1#pair=abc",
            "https://example.com/pair?#pair=abc",
        )
        for (raw in invalid) {
            assertNull("expected invalid pairing path: $raw", HostUrlPolicy.parsePairingUrl(raw))
        }
    }

    @Test
    fun unifiedPairingUrlKeepsOnlyPrivateLanHintAndPairToken() {
        val gateway = HostUrlPolicy.parsePairingUrl(
            "https://dsh.example.com/pair#pair=tok_123&lan=http%3A%2F%2F192.168.8.176%3A43128",
        )
        assertEquals("https://dsh.example.com", gateway?.origin)
        assertEquals("http://192.168.8.176:43128", gateway?.lanHint)
        assertEquals("tok_123", gateway?.pairToken)
        assertEquals("http://192.168.8.176:43128/pair#pair=tok_123", gateway?.let { HostUrlPolicy.lanPairingUrl(it) })

        val relay = HostUrlPolicy.parsePairingUrl(
            "https://relay.example.com/pair#v=1&ticket=tkt_1&key=spki_1&lan=http%3A%2F%2F10.0.0.7%3A43128",
        )
        assertEquals("http://10.0.0.7:43128", relay?.lanHint)
        assertNull(relay?.pairToken)
        assertNull(relay?.let { HostUrlPolicy.lanPairingUrl(it) })

        for (badLan in listOf("https%3A%2F%2Fevil.example", "http%3A%2F%2F8.8.8.8%3A80", "http%3A%2F%2F172.32.0.1")) {
            val ignored = HostUrlPolicy.parsePairingUrl("https://dsh.example.com/pair#pair=tok_123&lan=$badLan")
            assertEquals("https://dsh.example.com", ignored?.origin)
            assertNull("expected non-private lan hint dropped: $badLan", ignored?.lanHint)
            assertEquals("tok_123", ignored?.pairToken)
        }
    }

    @Test
    fun pairingMaliciousSchemesAndUserInfoAreRejected() {
        val invalid = listOf(
            "javascript:alert(1)//pair#pair=abc",
            "file:///etc/passwd#pair=abc",
            "intent://example.com/pair#pair=abc#Intent;end",
            "data:text/html,<script>alert(1)</script>#pair=abc",
            "ftp://example.com/pair#pair=abc",
            "//example.com/pair#pair=abc",
            "/pair#pair=abc",
            "https://user@example.com/pair#pair=abc",
            "https://user:pass@example.com/pair#pair=abc",
            "https://example.com@evil.com/pair#pair=abc",
        )
        for (raw in invalid) {
            assertNull("expected malicious pairing URL rejected: $raw", HostUrlPolicy.parsePairingUrl(raw))
        }
    }

    @Test
    fun sameOriginNormalizesDefaultPortsAndHostCase() {
        assertTrue(HostUrlPolicy.sameOrigin("https://EXAMPLE.com:443/a?b=1#c", "https://example.com/other"))
        assertTrue(HostUrlPolicy.sameOrigin("http://localhost:80/a", "http://localhost/b"))
        assertTrue(HostUrlPolicy.sameOrigin("http://127.0.0.1:3000/a", "http://127.0.0.1:3000/b"))
        assertTrue(HostUrlPolicy.sameOrigin("https://example.com:8443", "https://example.com:8443/x"))
        assertTrue(HostUrlPolicy.sameOrigin("http://[::1]:3000/a", "http://[0:0:0:0:0:0:0:1]:3000/b"))
    }

    @Test
    fun sameOriginRejectsDifferentSchemePortHostOrInvalid() {
        assertFalse(HostUrlPolicy.sameOrigin("http://example.com", "https://example.com"))
        assertFalse(HostUrlPolicy.sameOrigin("https://example.com:443", "https://example.com:8443"))
        assertFalse(HostUrlPolicy.sameOrigin("http://localhost:3000", "http://localhost:3001"))
        assertFalse(HostUrlPolicy.sameOrigin("https://a.example.com", "https://b.example.com"))
        assertFalse(HostUrlPolicy.sameOrigin("https://example.com.evil.com", "https://example.com"))
        assertFalse(HostUrlPolicy.sameOrigin(null, "https://example.com"))
        assertFalse(HostUrlPolicy.sameOrigin("https://example.com", null))
        assertFalse(HostUrlPolicy.sameOrigin("javascript:alert(1)", "javascript:alert(1)"))
        assertFalse(HostUrlPolicy.sameOrigin("https://example.com@evil.com", "https://evil.com"))
        assertFalse(HostUrlPolicy.sameOrigin("not a url", "not a url"))
    }

    @Test
    fun workspacePreviewUrlPolicy() {
        val origin = "https://dsh.example.com"
        assertTrue(HostUrlPolicy.isWorkspacePreviewUrl("https://dsh.example.com/rc/workspace-preview/abc/index.html?x=1", origin))
        assertTrue(HostUrlPolicy.isWorkspacePreviewPath("https://dsh.example.com/rc/workspace-preview/abc/index.html?x=1", origin))
        assertTrue(HostUrlPolicy.isWorkspacePreviewUrl("https://dsh.example.com/rc/workspace-file?path=a.txt", origin))
        assertFalse(HostUrlPolicy.isWorkspacePreviewPath("https://dsh.example.com/rc/workspace-file?path=a.txt", origin))
        assertFalse(HostUrlPolicy.isWorkspacePreviewUrl("https://dsh.example.com/rc/workspace-file", origin))
        assertFalse(HostUrlPolicy.isWorkspacePreviewUrl("https://dsh.example.com/rc/workspace-preview/", origin))
        assertFalse(HostUrlPolicy.isWorkspacePreviewUrl("https://dsh.example.com/rc/workspace-preview", origin))
        assertFalse(HostUrlPolicy.isWorkspacePreviewUrl("https://evil.example.com/rc/workspace-preview/x", origin))
        assertFalse(HostUrlPolicy.isWorkspacePreviewUrl("http://dsh.example.com/rc/workspace-preview/x", origin))
        assertFalse(HostUrlPolicy.isWorkspacePreviewUrl("file:///rc/workspace-preview/x", origin))
        assertFalse(HostUrlPolicy.isWorkspacePreviewUrl("javascript:alert(1)//rc/workspace-preview/x", origin))
        assertTrue(HostUrlPolicy.isWorkspacePreviewUrl("http://10.0.2.2:3000/rc/workspace-preview/x", "http://10.0.2.2:3000"))
    }

    @Test
    fun previewNavigationAcceptsOnlyHttpAndHttps() {
        assertTrue(HostUrlPolicy.isHttpUrl("https://github.com/winlin926/dsh-carry"))
        assertTrue(HostUrlPolicy.isHttpUrl("http://example.com/report?x=1#top"))
        assertFalse(HostUrlPolicy.isHttpUrl("file:///etc/passwd"))
        assertFalse(HostUrlPolicy.isHttpUrl("javascript:alert(1)"))
        assertFalse(HostUrlPolicy.isHttpUrl("content://media/external/images/1"))
        assertFalse(HostUrlPolicy.isHttpUrl("about:blank"))
        assertFalse(HostUrlPolicy.isHttpUrl(null))
    }
}
