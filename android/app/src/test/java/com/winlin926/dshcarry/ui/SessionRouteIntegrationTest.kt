package com.winlin926.dshcarry.ui

import com.winlin926.dshcarry.engine.NetworkState
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRoute
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.net.LanFastProbe
import com.winlin926.dshcarry.net.ProbeResult
import com.winlin926.dshcarry.net.RouteAccess
import com.winlin926.dshcarry.net.RouteAccess.AuthCheckResult
import com.winlin926.dshcarry.net.RouteReachabilityCache
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class SessionRouteIntegrationTest {
    private val public = "https://desktop.example"
    private val home = "https://home.example"
    private val other = "https://other.example"
    private val lan = "http://192.168.1.11"
    private val host = HostRecord("desktop", "Home", public, "gateway", "known", routes = listOf(
        HostRoute(HostRouteType.LAN, other), HostRoute(HostRouteType.LAN, home), HostRoute(HostRouteType.LAN, lan),
    ), preferredRouteOrigin = home)

    @Test fun returnsHomeOnlyAfterFingerprintAdvertisementAndAuthenticatedPing() = runBlocking {
        val candidates = LanEntryPolicy.alternateEntries(host, public, NetworkState("wifi", false), null,
            RouteReachabilityCache.Entry.Reachable(other), { false }, { null })
        assertEquals(listOf(home, other, lan), candidates)
        val steps = mutableListOf<String>()
        val winner = LanFastProbe.probeParallel(candidates, host.fingerprint, probeFn = { origin, _ ->
            ProbeResult(true, 1L, fingerprint = if (origin == home) "known" else "foreign")
        }) { target ->
            RouteAccess.authorize(host, target, null,
                cookies = { if (it == public) "dsh_session=relay; dsh_rc=test" else null },
                advertised = { _, to -> steps.add("advertised"); to == home },
                check = { to, value ->
                    assertEquals(home, to)
                    assertEquals("dsh_rc=test", value)
                    steps.add("ping")
                    AuthCheckResult.AUTHORIZED
                },
                mirror = { from, to -> steps.add("mirror"); from == public && to == home },
            ) == AuthCheckResult.AUTHORIZED
        }
        assertEquals(home, winner?.origin)
        assertEquals(listOf("advertised", "ping", "mirror"), steps)
        assertEquals(public, LanEntryPolicy.publicFallbackOrigin(host, home))
        assertEquals(home, host.preferredRouteOrigin)
    }

    @Test fun neverMirrorsCredentialsOnRejectedOrAmbiguousChecks() {
        for (result in AuthCheckResult.entries.filterNot { it == AuthCheckResult.AUTHORIZED }) {
            assertEquals(result, RouteAccess.authorize(host, home, null,
                cookies = { if (it == public) "dsh_rc=test" else null }, mirror = { _, _ -> error("unexpected mirror") },
                advertised = { _, _ -> true }, check = { _, _ -> result }))
        }
        assertEquals(AuthCheckResult.UNAUTHORIZED, RouteAccess.authorize(host.copy(kind = HostRecord.KIND_SERVICE), home, null,
            cookies = { "dsh_session=relay" }, mirror = { _, _ -> error("relay cookie") },
            advertised = { _, _ -> error("relay gateway") }))
    }

    @Test fun independentHttpPairingWorksButAnOldMirroredCookieIsBlockedBeforeNetworkIo() {
        fun authorize(local: String) = RouteAccess.authorize(host, lan, host.copy(origin = lan),
            cookies = { if (it == lan) local else "dsh_rc=public" },
            mirror = { _, _ -> error("plaintext mirror") },
            advertised = { _, _ -> false },
            check = { _, cookie -> assertEquals("dsh_rc=independent", cookie); AuthCheckResult.AUTHORIZED })
        assertEquals(AuthCheckResult.UNAUTHORIZED, authorize("dsh_rc=public"))
        assertEquals(AuthCheckResult.AUTHORIZED, authorize("dsh_rc=independent"))
    }

    @Test fun staleHttpsLanMirrorIsReplacedOnlyAfterFreshPublicCredentialAuthorizes() {
        val steps = mutableListOf<String>()
        val result = RouteAccess.authorize(host, home, null,
            cookies = { if (it == public) "dsh_session=relay; dsh_rc=new" else "dsh_rc=old" },
            advertised = { _, to -> steps.add("advertised"); to == home },
            mirror = { from, to -> steps.add("mirror:$from->$to"); from == public && to == home },
            check = { target, value ->
                steps.add("ping:$target:$value")
                if (value == "dsh_rc=new") AuthCheckResult.AUTHORIZED else AuthCheckResult.REVOKED
            })
        assertEquals(AuthCheckResult.AUTHORIZED, result)
        assertEquals(
            listOf("ping:$home:dsh_rc=old", "advertised", "ping:$home:dsh_rc=new", "mirror:$public->$home"),
            steps,
        )
    }

    @Test fun freshPublicCredentialThatIsRejectedOrTransientNeverOverwritesTheLanMirror() {
        for (fresh in listOf(AuthCheckResult.UNAUTHORIZED, AuthCheckResult.REVOKED, AuthCheckResult.TRANSIENT_ERROR)) {
            var mirrored = false
            val result = RouteAccess.authorize(host, home, null,
                cookies = { if (it == public) "dsh_rc=new" else "dsh_rc=old" },
                advertised = { _, _ -> true },
                mirror = { _, _ -> mirrored = true; true },
                check = { _, value -> if (value == "dsh_rc=new") fresh else AuthCheckResult.UNAUTHORIZED })
            assertEquals(fresh, result)
            assertFalse(mirrored)
        }
    }

    @Test fun transientLanCheckDoesNotStartAMirrorOrOverwrite() {
        var mirrored = false
        val result = RouteAccess.authorize(host, home, null,
            cookies = { if (it == public) "dsh_rc=new" else "dsh_rc=old" },
            advertised = { _, _ -> error("unexpected advertisement") },
            mirror = { _, _ -> mirrored = true; true },
            check = { _, _ -> AuthCheckResult.TRANSIENT_ERROR })
        assertEquals(AuthCheckResult.TRANSIENT_ERROR, result)
        assertFalse(mirrored)
    }

    @Test fun unadvertisedLanOriginIsNotRecheckedOrMirroredOverTheOldValue() {
        val result = RouteAccess.authorize(host, home, null,
            cookies = { if (it == public) "dsh_rc=new" else "dsh_rc=old" },
            advertised = { _, _ -> false },
            mirror = { _, _ -> error("unexpected mirror") },
            check = { _, value -> if (value == "dsh_rc=new") error("unexpected fresh ping") else AuthCheckResult.UNAUTHORIZED })
        assertEquals(AuthCheckResult.UNAUTHORIZED, result)
    }

    @Test fun httpLanIndependentPairingIsReplacedOnlyByAnIssuedLanCredential() {
        val issued = "11111111-2222-3333-4444-555555555555.abcdefghijklmnopqrstuvwxyz0123456789"
        val written = mutableListOf<Pair<String, String>>()
        val result = RouteAccess.authorize(host, lan, host.copy(origin = lan, routes = emptyList()),
            cookies = { if (it == lan) "dsh_rc=local-old" else "dsh_rc=public-new" },
            mirror = { _, _ -> error("plaintext mirror") },
            advertised = { _, _ -> true },
            check = { _, cookie -> if (cookie == "dsh_rc=$issued") AuthCheckResult.AUTHORIZED else AuthCheckResult.UNAUTHORIZED },
            setOriginCookie = { origin, credential -> written.add(origin to credential); true },
            requestLan = { _, _, header ->
                assertEquals("dsh_rc=public-new", header)
                issued
            })
        assertEquals(AuthCheckResult.AUTHORIZED, result)
        assertEquals(listOf(lan to issued), written)
    }
}
