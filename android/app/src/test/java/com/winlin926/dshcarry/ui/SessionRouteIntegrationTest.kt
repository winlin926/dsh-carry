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

    @Test fun autoComparesTheSameRoutesRegardlessOfSavedOrActiveOrigin() {
        val second = "https://second.example"
        val relay = "https://relay.example"
        val routes = host.routes + listOf(
            HostRoute(HostRouteType.PUBLIC, public), HostRoute(HostRouteType.PUBLIC, second),
            HostRoute(HostRouteType.SELF_HOSTED, relay),
        )
        val eligible = setOf(public, second, lan, home)
        for (saved in eligible) for (active in eligible) {
            val record = host.copy(origin = saved, routes = routes, preferredRouteOrigin = null)
            val candidates = LanEntryPolicy.alternateEntries(record, active, NetworkState("wifi", false),
                null, null, { it == other }, { null })
            assertEquals("$saved via $active", eligible - active, candidates.toSet())
            assertEquals(candidates.distinct(), candidates)
        }
    }

    @Test fun reloadingNeedsAMeaningfulWinEvenOnLowLatencyNetworks() {
        for ((slow, fast) in listOf(40L to 5L, 30L to 2L, 8L to 4L)) {
            assertTrue(LanEntryPolicy.worthNavigating(slow, fast))
            assertFalse(LanEntryPolicy.worthNavigating(fast, slow))
        }
        for ((slow, fast) in listOf(5L to 3L, 40L to 38L, 900L to 850L)) {
            assertFalse(LanEntryPolicy.worthNavigating(slow, fast))
        }
    }

    @Test fun twoWinsAreRequiredAndFastestUnauthorizedOrForeignEntryDoesNotBlockTheNext() = runBlocking {
        for ((active, authorized) in listOf(public to lan, lan to public)) {
            val checks = mutableListOf<String>()
            val choice = LanEntryPolicy.chooseForSession(
                active, listOf(authorized, home, other), "known", null, { null },
                probe = { origin ->
                    val ms = when (origin) {
                        active -> 40L
                        authorized -> 5L
                        home -> 3L
                        else -> 1L
                    }
                    ProbeResult(true, ms, fingerprint = if (origin == other) "foreign" else "known")
                },
                authorize = {
                    checks.add(it)
                    if (it == authorized) AuthCheckResult.AUTHORIZED else AuthCheckResult.UNAUTHORIZED
                },
            )
            assertEquals(listOf(home, authorized), checks)
            assertEquals(LanEntryPolicy.Choice(authorized, 5L, LanEntryPolicy.Reason.FASTER), choice)
        }
    }

    @Test fun aSingleSpikeAnActivePinOrAFasterWebRtcChannelPreventsNavigation() = runBlocking {
        suspend fun compare(pin: String? = null, direct: Long? = null): LanEntryPolicy.Choice? {
            var samples = 0
            return LanEntryPolicy.chooseForSession(
                public, listOf(lan), "known", pin, { direct },
                probe = { origin ->
                    val ms = if (origin == public) 40L else if (++samples == 1) 5L else 60L
                    ProbeResult(true, ms, fingerprint = "known")
                },
                authorize = { error("must not touch credentials") },
            ).also { assertEquals(if (pin == null && direct == null) 2 else 0, samples) }
        }
        assertNull(compare())
        assertNull(compare(pin = public))
        assertNull(compare(direct = 2L))
    }

    @Test fun aLostPinnedEntryCanFailOverAndOnlyDefiniteRejectionNeedsPairing() = runBlocking {
        for (result in AuthCheckResult.entries) {
            val choice = LanEntryPolicy.chooseForSession(
                lan, listOf(public), "known", lan, { null },
                probe = { if (it == lan) ProbeResult.OFFLINE else ProbeResult(true, 90L, fingerprint = "known") },
                authorize = { result },
            )
            val expected = when (result) {
                AuthCheckResult.AUTHORIZED -> LanEntryPolicy.Reason.FAILOVER
                AuthCheckResult.TRANSIENT_ERROR -> null
                AuthCheckResult.REVOKED, AuthCheckResult.UNAUTHORIZED -> LanEntryPolicy.Reason.NEEDS_PAIRING
            }
            assertEquals(result.name, expected, choice?.reason)
        }
    }

    @Test fun aRejectedShortcutNeverPromptsWhileTheCurrentEntryWorks() = runBlocking {
        var attempted = false
        val choice = LanEntryPolicy.chooseForSession(
            public, listOf(lan), "known", null, { null },
            probe = { ProbeResult(true, if (it == public) 40L else 5L, fingerprint = "known") },
            authorize = { attempted = true; AuthCheckResult.UNAUTHORIZED },
        )
        assertTrue(attempted)
        assertNull(choice)
    }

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
            setOriginCookie = { origin, credential, _ -> written.add(origin to credential); true },
            requestLan = { _, _, header ->
                assertEquals("dsh_rc=public-new", header)
                issued
            })
        assertEquals(AuthCheckResult.AUTHORIZED, result)
        assertEquals(listOf(lan to issued), written)
    }
}
