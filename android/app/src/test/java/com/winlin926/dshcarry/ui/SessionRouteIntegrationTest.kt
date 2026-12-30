package com.winlin926.dshcarry.ui

import com.winlin926.dshcarry.engine.NetworkState
import com.winlin926.dshcarry.model.ConnectionMode
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRoute
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.model.RouteRequest
import com.winlin926.dshcarry.net.LanPrefetcher
import com.winlin926.dshcarry.net.ProbeResult
import com.winlin926.dshcarry.net.RouteAccess.AuthCheckResult
import com.winlin926.dshcarry.net.RouteAccess.Authorization
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.*
import org.junit.Test

class SessionRouteIntegrationTest {
    private val public = "https://desktop.example"
    private val second = "https://second.example"
    private val home = "https://home.example"
    private val other = "https://other.example"
    private val lan = "http://192.168.1.11"
    private val host = HostRecord("desktop", "Home", public, "gateway", "known", routes = listOf(
        HostRoute(HostRouteType.LAN, other), HostRoute(HostRouteType.LAN, home), HostRoute(HostRouteType.LAN, lan),
    ))

    private fun probes(measure: suspend (String) -> ProbeResult) = LanPrefetcher(probeFn = { origin, _ -> measure(origin) })

    @Test fun cellularLaunchAllowsDiscoveryAndAuthorizationToFinishOnTheOnlyPublicRoute() = runBlocking {
        val saved = host.copy(origin = lan, kind = HostRecord.KIND_LAN,
            routes = listOf(HostRoute(HostRouteType.PUBLIC, public)))
        val candidates = ConnectionPolicy.launchProbeBudgets(saved, lan, NetworkState("cellular", false),
            null, null, { false }, { null })
        assertEquals(setOf(public), candidates.keys)
        val handle = probes {
            delay(800)
            ProbeResult(true, 800, fingerprint = "known")
        }.probeNow(candidates)
        val winner = ConnectionPolicy.firstAuthorized(saved, handle, { fail("unexpected rejection") }) {
            delay(600)
            AuthCheckResult.AUTHORIZED
        }
        assertEquals(public, winner?.origin)
    }

    @Test fun vpnLimitsOnlyLanAndWifiDiscardsPrefetchWithDifferentBudgets() = runBlocking {
        fun plan(network: NetworkState) = ConnectionPolicy.launchProbeBudgets(host, public, network,
            null, null, { false }, { null })
        val vpn = plan(NetworkState("cellular", true))
        val wifi = plan(NetworkState("wifi", false))
        assertEquals(400L, vpn[lan])
        assertEquals(1_000L, wifi[lan])
        assertEquals(wifi[public], vpn[public])
        val probes = LanPrefetcher(probeFn = { target, budget ->
            if (target == public && budget >= 1_400L) ProbeResult(true, 1_400, fingerprint = "known")
            else ProbeResult.OFFLINE
        })
        probes.startCandidates(public, vpn)
        assertNull(probes.consumeCandidates(public, wifi))
        probes.startCandidates(public, vpn)
        val handle = probes.consumeCandidates(public, vpn)!!
        val winner = ConnectionPolicy.firstAuthorized(host, handle, { fail("unexpected rejection") }) { AuthCheckResult.AUTHORIZED }
        assertEquals(public, winner?.origin)
    }

    @Test fun returningToAutomaticOnAnAlternateEntryChecksSavedRoutesWithoutWaitingForDiscovery() = runBlocking {
        val restricted = host.copy(mode = ConnectionMode.LAN_ONLY)
        val automatic = restricted.copy(mode = ConnectionMode.AUTO)
        val scheduled = mutableListOf<Long>()
        ConnectionPolicy.resumeAutomatic(automatic, lan, refresh = { error("not on the primary entry") },
            schedule = { scheduled.add(it) })
        assertEquals(listOf(500L), scheduled)
        val targets = ConnectionPolicy.alternateEntries(automatic, lan, NetworkState("wifi", false),
            null, null, { false }, { null })
        assertTrue(public in targets)
    }

    @Test fun automaticChecksStartBeforeDiscoveryAndRestartWhenItAddsTheFirstAlternative() = runBlocking {
        val primary = host.copy(routes = emptyList())
        val scheduled = mutableListOf<Long>()
        ConnectionPolicy.resumeAutomatic(primary, public, refresh = {
            assertEquals(listOf(500L), scheduled)
            host
        }, schedule = { scheduled.add(it) })
        assertEquals(listOf(500L, 500L), scheduled)
        for (result in listOf(null, host.copy(name = "Renamed"))) {
            scheduled.clear()
            ConnectionPolicy.resumeAutomatic(host, public, refresh = { result }, schedule = { scheduled.add(it) })
            assertEquals(listOf(500L), scheduled)
        }
    }

    @Test fun startupReportsOnlyDefiniteRejectionsAndNeverSelectsThem() = runBlocking {
        val rejected = mutableListOf<String>()
        val checked = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
        val handle = probes { target ->
            ProbeResult(true, 10, fingerprint = if (target == other) "foreign" else "known")
        }.probeNow(host.allowedRoutes.associate { it.origin to 1_000L })
        val result = ConnectionPolicy.firstAuthorized(host, handle, rejected::add) { target ->
            checked.add(target)
            if (target == home) AuthCheckResult.TRANSIENT_ERROR else AuthCheckResult.UNAUTHORIZED
        }
        assertNull(result)
        assertEquals(setOf(public, home, lan), checked)
        assertEquals(setOf(lan, public), rejected.toSet())
    }

    @Test fun coldResumeUsesTheAddressProvenAfterTheDraftWasRead() {
        val before = host.copy(origin = lan, routes = emptyList())
        val request = RouteRequest(before)
        val moved = "http://192.168.1.11:59395"
        val draft = WorkspaceResume(before, moved, PageStateSnapshot(sessionId = "chat", draftText = "unsent"))
        fun matches(saved: HostRecord) = draft.matches(request.owner(mapOf(lan to saved), moved), moved)
        val after = before.copy(recoveredLan = moved)
        assertFalse(matches(before))
        assertTrue(matches(after))
        assertFalse(matches(after.copy(id = "repaired")))
        assertFalse(matches(after.copy(fingerprint = "different")))
        assertFalse(matches(after.copy(mode = ConnectionMode.PUBLIC_ONLY)))
    }

    @Test fun coldResumeIsBoundToTheVerifiedEntryAndOriginalComputer() {
        val record = host.copy(computerFingerprint = "computer")
        val resume = WorkspaceResume(record, lan, PageStateSnapshot(sessionId = "chat"))
        assertTrue(resume.matches(record.copy(name = "Renamed"), lan))
        assertFalse(resume.matches(record, public))
        assertFalse(resume.matches(record.copy(mode = ConnectionMode.PUBLIC_ONLY), lan))
        assertFalse(resume.matches(record.copy(computerFingerprint = "another"), lan))
        assertFalse(resume.matches(record.copy(id = "paired-again"), lan))
        assertFalse(resume.matches(null, lan))
    }

    @Test fun autoComparesTheSameRoutesRegardlessOfSavedOrActiveOrigin() {
        val relay = "https://relay.example"
        val routes = host.routes + listOf(
            HostRoute(HostRouteType.PUBLIC, public), HostRoute(HostRouteType.PUBLIC, second),
            HostRoute(HostRouteType.SELF_HOSTED, relay),
        )
        val eligible = setOf(public, second, lan, home)
        for (saved in eligible) for (active in eligible) {
            val record = host.copy(origin = saved, routes = routes)
            val candidates = ConnectionPolicy.alternateEntries(record, active, NetworkState("wifi", false),
                null, null, { it == other }, { null })
            assertEquals("$saved via $active", eligible - active, candidates.toSet())
            assertEquals(candidates.distinct(), candidates)
        }
    }

    @Test fun reloadingNeedsAMeaningfulWinEvenOnLowLatencyNetworks() {
        for ((slow, fast) in listOf(40L to 5L, 30L to 2L, 8L to 4L)) {
            assertTrue(ConnectionPolicy.worthNavigating(slow, fast))
            assertFalse(ConnectionPolicy.worthNavigating(fast, slow))
        }
        for ((slow, fast) in listOf(5L to 3L, 40L to 38L, 900L to 850L)) {
            assertFalse(ConnectionPolicy.worthNavigating(slow, fast))
        }
    }

    @Test fun twoWinsAreRequiredAndFastestUnauthorizedOrForeignEntryDoesNotBlockTheNext() = runBlocking {
        for ((active, authorized) in listOf(public to lan, lan to public)) {
            val checks = java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
            val rejected = CompletableDeferred<Unit>()
            val choice = ConnectionPolicy.chooseForSession(
                active, listOf(authorized, home, other), { "known" }, { null },
                probes = probes { origin ->
                    val ms = when (origin) {
                        active -> 40L
                        authorized -> 5L
                        home -> 3L
                        else -> 1L
                    }
                    ProbeResult(true, ms, fingerprint = if (origin == other) "foreign" else "known")
                },
                prepare = {
                    checks.add(it)
                    if (it == authorized) {
                        withTimeout(1500L) { rejected.await() }
                        AuthCheckResult.AUTHORIZED
                    } else {
                        rejected.complete(Unit)
                        AuthCheckResult.UNAUTHORIZED
                    }
                },
            )
            assertEquals(setOf(home, authorized), checks)
            assertEquals(ConnectionPolicy.Choice(authorized, 5L, ConnectionPolicy.Reason.FASTER), choice)
        }
    }

    @Test fun aSingleSpikeOrAFasterWebRtcChannelPreventsNavigation() = runBlocking {
        suspend fun compare(direct: Long? = null): ConnectionPolicy.Choice? {
            var samples = 0
            return ConnectionPolicy.chooseForSession(
                public, listOf(lan), { "known" }, { direct },
                probes = probes { origin ->
                    val ms = if (origin == public) 40L else if (++samples == 1) 5L else 60L
                    ProbeResult(true, ms, fingerprint = "known")
                },
                prepare = { throw AssertionError("must not touch credentials") },
            ).also { assertEquals(if (direct == null) 2 else 0, samples) }
        }
        assertNull(compare())
        assertNull(compare(direct = 2L))
    }

    @Test fun cellularSkipsTheLostLanAndTriesTheNextPublicEntryWithoutASecondRound() = runBlocking {
        val samples = java.util.concurrent.atomic.AtomicInteger()
        val firstFailed = CompletableDeferred<Unit>()
        val choice = ConnectionPolicy.chooseForSession(
            lan, listOf(public, second), { "known" }, { null },
            probes = probes {
                check(it != lan)
                samples.incrementAndGet()
                ProbeResult(true, if (it == public) 10L else 20L, fingerprint = "known")
            },
            prepare = {
                if (it == public) Authorization {
                    firstFailed.complete(Unit)
                    AuthCheckResult.TRANSIENT_ERROR
                } else {
                    withTimeout(1500L) { firstFailed.await() }
                    AuthCheckResult.AUTHORIZED
                }
            },
            activeUnavailable = true,
        )
        assertEquals(ConnectionPolicy.Choice(second, 20L, ConnectionPolicy.Reason.FAILOVER), choice)
        assertEquals(2, samples.get())
    }

    @Test fun vpnAndAlternativeShareTheFirstLanSampleAndStartTogether() = runBlocking {
        val vpn = CompletableDeferred<ProbeResult>()
        val measured = mutableListOf<String>()
        val choice = withTimeout(1500L) {
            ConnectionPolicy.chooseForSession(
                lan, listOf(public), { "known" }, { null },
                probes = probes {
                    measured.add(it)
                    vpn.complete(ProbeResult(true, 600L, fingerprint = "known"))
                    ProbeResult(true, 20L, fingerprint = "known")
                },
                prepare = { AuthCheckResult.AUTHORIZED },
                initialProbe = vpn,
            )
        }
        assertEquals(listOf(public), measured)
        assertEquals(ConnectionPolicy.Choice(public, 20L, ConnectionPolicy.Reason.FASTER), choice)
    }

    @Test fun recoveryDoesNotWaitForASilentProbeOrAStalledAuthorization() = runBlocking {
        val probing = CompletableDeferred<Unit>()
        val verifying = CompletableDeferred<Unit>()
        val probeCancelled = CompletableDeferred<Unit>()
        val checkCancelled = CompletableDeferred<Unit>()
        val choice = withTimeout(2000L) {
            ConnectionPolicy.chooseForSession(
                lan, listOf(public, second, other), { "known" }, { null },
                probes = probes { origin ->
                    if (origin == other) {
                        probing.complete(Unit)
                        try { awaitCancellation() } finally { probeCancelled.complete(Unit) }
                    }
                    ProbeResult(true, if (origin == public) 1L else 20L, fingerprint = "known")
                },
                prepare = { origin ->
                    if (origin == public) {
                        verifying.complete(Unit)
                        try { awaitCancellation() } finally { checkCancelled.complete(Unit) }
                    }
                    probing.await()
                    verifying.await()
                    AuthCheckResult.AUTHORIZED
                },
                activeUnavailable = true,
            )
        }
        assertEquals(ConnectionPolicy.Choice(second, 20L, ConnectionPolicy.Reason.FAILOVER), choice)
        withTimeout(1500L) { probeCancelled.await(); checkCancelled.await() }
    }

    @Test fun aLostEntryCanOnlyFailOverToAnAuthorizedRoute() = runBlocking {
        for (result in AuthCheckResult.entries) {
            val choice = ConnectionPolicy.chooseForSession(
                lan, listOf(public), { "known" }, { null },
                probes = probes { if (it == lan) ProbeResult.OFFLINE else ProbeResult(true, 90L, fingerprint = "known") },
                prepare = { result },
            )
            val expected = if (result == AuthCheckResult.AUTHORIZED) ConnectionPolicy.Reason.FAILOVER else null
            assertEquals(result.name, expected, choice?.reason)
        }
    }

    @Test fun aRejectedShortcutNeverPromptsWhileTheCurrentEntryWorks() = runBlocking {
        var attempted = false
        val choice = ConnectionPolicy.chooseForSession(
            public, listOf(lan), { "known" }, { null },
            probes = probes { ProbeResult(true, if (it == public) 40L else 5L, fingerprint = "known") },
            prepare = { attempted = true; AuthCheckResult.UNAUTHORIZED },
        )
        assertTrue(attempted)
        assertNull(choice)
    }

    @Test fun relayDiscoveryAndLanMustMatchTheirOwnIdentities() {
        val relay = host.copy(kind = HostRecord.KIND_SERVICE, computerFingerprint = "computer")
        assertEquals("known", relay.fingerprintFor(public))
        assertEquals("computer", relay.fingerprintFor(lan))
    }
}
