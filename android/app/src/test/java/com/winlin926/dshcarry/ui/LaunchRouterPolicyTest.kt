package com.winlin926.dshcarry.ui

import com.winlin926.dshcarry.engine.NetworkState
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRoute
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.net.HostUrlPolicy
import com.winlin926.dshcarry.net.LanPrefetcher
import com.winlin926.dshcarry.net.LanFastProbe
import com.winlin926.dshcarry.net.ProbeCall
import com.winlin926.dshcarry.net.ProbeOutcome
import com.winlin926.dshcarry.net.ProbeResult
import com.winlin926.dshcarry.net.RouteAccess
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeoutOrNull
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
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
    fun lanCandidatesExcludeCurrentAndUnrelatedHosts() {
        val public = "https://dsh.example"
        val lan = "http://192.168.8.176:43128"
        val record = HostRecord("h1", "desktop", public, HostRecord.KIND_GATEWAY,
            routes = listOf(HostRoute(HostRouteType.LAN, lan)))
        val wifi = NetworkState("wifi", false)
        assertEquals(listOf(lan), ConnectionPolicy.selectCandidates(record, public, wifi))
        assertTrue(ConnectionPolicy.selectCandidates(record, lan, wifi).isEmpty())
        assertTrue(ConnectionPolicy.selectCandidates(record, "https://other.example", wifi).isEmpty())
    }

    @Test
    fun lanPrefetcherReusesMatchingResultAndIsSingleUse() = runBlocking {
        val clock = AtomicLong(1_000L)
        val prefetcher = LanPrefetcher(
            dispatcher = Dispatchers.Unconfined,
            nowMs = { clock.get() },
            probeFn = { _, _ ->
                clock.addAndGet(25L)
                ProbeResult(online = true, latencyMs = 12L)
            },
        )
        val candidates = mapOf("http://192.168.8.176:43128" to 1_000L)
        prefetcher.startCandidates("https://dsh.example", candidates)
        val handle = prefetcher.consumeCandidates("https://dsh.example", candidates)
        assertNotNull(handle)
        val snapshot = handle!!.awaitFirstMatch(null)!!
        assertTrue(snapshot.result.online)
        assertEquals(12L, snapshot.result.latencyMs)
        assertEquals(25L, snapshot.elapsedMs)
        assertNull(prefetcher.consumeCandidates("https://dsh.example", candidates))
    }

    @Test
    fun lanPrefetcherExpiresCompletedResultAfterMaxAge() {
        val clock = AtomicLong(1_000L)
        val prefetcher = LanPrefetcher(
            dispatcher = Dispatchers.Unconfined,
            nowMs = { clock.get() },
            probeFn = { _, _ ->
                clock.addAndGet(50L)
                ProbeResult(online = true, latencyMs = 10L)
            },
        )
        val candidates = mapOf("http://192.168.8.176:43128" to 1_000L)
        prefetcher.startCandidates("https://dsh.example", candidates)
        clock.set(4_051L)
        assertNull(prefetcher.consumeCandidates("https://dsh.example", candidates, maxAgeMs = 3_000L))
    }

    @Test
    fun lanPrefetcherCancelsAndReturnsNullOnMismatchedOriginOrTarget() {
        val cancelled = AtomicBoolean(false)
        val gate = CompletableDeferred<Unit>()
        val prefetcher = LanPrefetcher(
            dispatcher = Dispatchers.Default,
            nowMs = { 1_000L },
            probeFn = { _, _ ->
                try {
                    gate.await()
                    ProbeResult(online = true, latencyMs = 5L)
                } finally {
                    cancelled.set(true)
                }
            },
        )
        val candidates = mapOf("http://192.168.8.176:43128" to 1_000L)
        prefetcher.startCandidates("https://dsh.example", candidates)
        assertNull(prefetcher.consumeCandidates("https://other.example", candidates))
        assertNull(prefetcher.consumeCandidates("https://dsh.example", candidates))

        prefetcher.startCandidates("https://dsh.example", candidates)
        assertNull(prefetcher.consumeCandidates("https://dsh.example", mapOf("http://192.168.8.99:43128" to 1_000L)))
        gate.complete(Unit)
        assertTrue(cancelled.get() || prefetcher.consumeCandidates("https://dsh.example", candidates) == null)
    }

    @Test
    fun lanPrefetcherRetriesOnceOnUnknownOutcomeWhenBudgetRemains() = runBlocking {
        val clock = AtomicLong(1_000L)
        val budgets = mutableListOf<Long>()
        val prefetcher = LanPrefetcher(
            dispatcher = Dispatchers.Unconfined,
            nowMs = { clock.get() },
            probeFn = { _, budget ->
                budgets += budget
                if (budgets.size == 1) {
                    clock.addAndGet(150L)
                    ProbeResult.UNKNOWN
                } else {
                    clock.addAndGet(30L)
                    ProbeResult(online = true, latencyMs = 18L)
                }
            },
        )
        val candidates = mapOf("http://192.168.8.176:43128" to 1_000L)
        prefetcher.startCandidates("https://dsh.example", candidates)
        val handle = prefetcher.consumeCandidates("https://dsh.example", candidates)
        assertNotNull(handle)
        val snapshot = handle!!.awaitFirstMatch(null)!!
        assertEquals(listOf(1_000L, 850L), budgets)
        assertEquals(ProbeOutcome.ONLINE, snapshot.result.outcome)
        assertEquals(180L, snapshot.elapsedMs)
    }

    @Test
    fun aSlowButTimelyRouteDoesNotLoseItsBudgetToARetry() = runBlocking {
        val origin = "https://slow.example.com"
        val match = LanFastProbe.probeParallel(listOf(origin), "fp", probeFn = { _, budget ->
            if (budget >= 800) ProbeResult(true, 800, fingerprint = "fp") else ProbeResult.UNKNOWN
        })
        assertEquals(origin, match?.origin)
    }

    @Test
    fun selectCandidatesOrdersHttpsFirstAndSupportsCellularVpn() {
        val pub = "https://dsh.example"
        val lanHttp1 = "http://192.168.137.1:43128"
        val lanHttp2 = "http://192.168.1.50:43128"
        val lanHttps = "https://lan.dsh.example"
        val record = HostRecord(
            id = "h1",
            name = "desktop",
            origin = pub,
            kind = HostRecord.KIND_GATEWAY,
            fingerprint = "fp-1",
            routes = listOf(
                HostRoute(HostRouteType.PUBLIC, pub),
                HostRoute(HostRouteType.LAN, lanHttp1),
                HostRoute(HostRouteType.LAN, lanHttps),
                HostRoute(HostRouteType.LAN, lanHttp2),
            ),
        )
        assertEquals(
            listOf(lanHttps, lanHttp1, lanHttp2),
            ConnectionPolicy.selectCandidates(record, pub, NetworkState("wifi", false)),
        )
        assertEquals(
            listOf(lanHttps, lanHttp1, lanHttp2),
            ConnectionPolicy.selectCandidates(record, pub, NetworkState("cellular", true)),
        )
        assertEquals(
            emptyList<String>(),
            ConnectionPolicy.selectCandidates(record, pub, NetworkState("cellular", false)),
        )
    }

    @Test
    fun parallelPrefetchPicksFirstVerifiedAuthorizedCandidateWithoutWaitingForDeadNic() = runBlocking {
        val deadNic = "http://192.168.137.1:43128"
        val spoofNic = "http://192.168.1.99:43128"
        val unauthNic = "http://192.168.1.50:43128"
        val goodNic = "https://lan.dsh.example"
        val deadStarted = CompletableDeferred<Unit>()
        val deadCancelled = CompletableDeferred<Unit>()
        val prefetcher = LanPrefetcher(
            dispatcher = Dispatchers.Default,
            probeFn = { origin, _ ->
                when (origin) {
                    deadNic -> try {
                        deadStarted.complete(Unit)
                        delay(5_000L)
                        ProbeResult.UNKNOWN
                    } finally {
                        deadCancelled.complete(Unit)
                    }
                    spoofNic -> ProbeResult(online = true, latencyMs = 2L, fingerprint = "wrong-fp")
                    unauthNic -> ProbeResult(online = true, latencyMs = 5L, fingerprint = "fp-1")
                    goodNic -> {
                        deadStarted.await()
                        ProbeResult(online = true, latencyMs = 15L, fingerprint = "fp-1")
                    }
                    else -> ProbeResult.OFFLINE
                }
            },
        )
        val candidates = listOf(deadNic, spoofNic, unauthNic, goodNic).associateWith { 2_000L }
        val startedAt = System.nanoTime()
        prefetcher.startCandidates("https://dsh.example", candidates)
        val handle = prefetcher.consumeCandidates("https://dsh.example", candidates)
        assertNotNull(handle)
        val winner = handle!!.awaitFirstMatch(expectedFingerprint = "fp-1") { candidate ->
            candidate == goodNic
        }
        val elapsedMs = (System.nanoTime() - startedAt) / 1_000_000L
        assertNotNull(winner)
        assertEquals(goodNic, winner!!.origin)
        assertTrue("winner must not wait for 5s dead NIC, took ${elapsedMs}ms", elapsedMs < 1_500L)
        assertNotNull("slow dead NIC probe should be cancelled after win", withTimeoutOrNull(1_500L) { deadCancelled.await() })
    }

    @Test
    fun lanPairedHostKeepsPublicRoutesAsFallbackOnLocalWifi() {
        val lan = "http://192.168.1.10:43128"
        val otherLan = "https://lan.example"
        val pub = "https://dsh.example"
        val record = HostRecord(
            id = "h1",
            name = "desktop",
            origin = lan,
            kind = HostRecord.KIND_LAN,
            fingerprint = "fp-1",
            routes = listOf(
                HostRoute(HostRouteType.LAN, lan),
                HostRoute(HostRouteType.LAN, otherLan),
                HostRoute(HostRouteType.PUBLIC, pub),
            ),
        )
        val wifi = NetworkState("wifi", false)
        assertEquals(
            listOf(otherLan, pub),
            ConnectionPolicy.alternateEntries(record, lan, wifi, null, null, { false }, { null }),
        )
    }

    @Test
    fun onlyDefiniteAuthorizationRejectionsBecomeTheUnauthorizedFallbackForALanCanonical() {
        val lan = "http://192.168.1.10:43128"
        val pub = "https://dsh.example"
        val relay = "https://relay.example"
        assertTrue(ConnectionPolicy.isAuthorizationRejection(RouteAccess.AuthCheckResult.UNAUTHORIZED))
        assertTrue(ConnectionPolicy.isAuthorizationRejection(RouteAccess.AuthCheckResult.REVOKED))
        assertTrue(!ConnectionPolicy.isAuthorizationRejection(RouteAccess.AuthCheckResult.TRANSIENT_ERROR))
        assertTrue(!ConnectionPolicy.isAuthorizationRejection(RouteAccess.AuthCheckResult.AUTHORIZED))
        // Probe failures and transient auth errors never enter the rejected list, so they stay on upstream.
        assertNull(ConnectionPolicy.unauthorizedFallback(canonicalIsLan = true, rejected = emptyList(), requestedEntryOrigin = pub))
        // A reachable public entry rejected by the server is kept for a LAN canonical...
        assertEquals(pub, ConnectionPolicy.unauthorizedFallback(canonicalIsLan = true, rejected = listOf(pub), requestedEntryOrigin = null))
        // ...and an explicit entry the user picked is preferred when several were rejected.
        assertEquals(relay, ConnectionPolicy.unauthorizedFallback(canonicalIsLan = true, rejected = listOf(pub, relay), requestedEntryOrigin = relay))
        // A public canonical stays authoritative and is never replaced by a rejected LAN entry.
        assertNull(ConnectionPolicy.unauthorizedFallback(canonicalIsLan = false, rejected = listOf(lan, pub), requestedEntryOrigin = lan))
        assertTrue(!ConnectionPolicy.isLanOrigin(HostRecord("h", "PC", pub, HostRecord.KIND_GATEWAY, "fp"), pub))
        assertTrue(ConnectionPolicy.isLanOrigin(HostRecord("h", "PC", lan, HostRecord.KIND_LAN, "fp"), lan))
    }

    @Test
    fun unifiedQrRacesLanAgainstPublicByRealLatency() = runBlocking {
        val link = HostUrlPolicy.parsePairingUrl(
            "https://dsh.example/pair#pair=tok_123&lan=http%3A%2F%2F192.168.1.10%3A43128",
        )!!
        val lanWins = LanFastProbe.racePairing(link, budgetMs = 400L) { origin, _ ->
            if (origin == link.lanHint) ProbeResult(true, 5L, fingerprint = "fp")
            else {
                delay(80L)
                ProbeResult(true, 90L, fingerprint = "fp")
            }
        }
        assertTrue(lanWins.lanWon)
        assertEquals("http://192.168.1.10:43128/pair#pair=tok_123", lanWins.url)
        assertEquals("https://dsh.example", lanWins.hostOrigin)

        val publicWins = LanFastProbe.racePairing(link, budgetMs = 400L) { origin, _ ->
            if (origin == link.origin) ProbeResult(true, 3L, fingerprint = "fp")
            else {
                delay(80L)
                ProbeResult(true, 90L, fingerprint = "fp")
            }
        }
        assertFalse(publicWins.lanWon)
        assertEquals(link.url, publicWins.url)
    }

    @Test
    fun automaticLaunchIncludesTheSavedOriginAndDoesNotSerializeAuth() = runBlocking {
        val public = "https://dsh.example"
        val lan = "http://192.168.2.2"
        val host = HostRecord("id", "Home", public, "gateway", "known",
            routes = listOf(HostRoute(HostRouteType.LAN, lan)))
        val candidates = ConnectionPolicy.launchProbeBudgets(host, public, NetworkState("wifi", false), null, null, { false }, { null })
        assertEquals(listOf(lan, public), candidates.keys.toList())
        val checkingLan = CompletableDeferred<Unit>()
        val handle = LanPrefetcher(probeFn = { origin, _ ->
            if (origin == public) checkingLan.await()
            ProbeResult(true, 5L, fingerprint = "known")
        }).probeNow(candidates)
        val winner = withTimeoutOrNull(1500L) {
            ConnectionPolicy.firstAuthorized(host, handle, { error("unexpected rejection") }) { origin ->
                if (origin == lan) {
                    checkingLan.complete(Unit)
                    delay(5000L)
                }
                RouteAccess.AuthCheckResult.AUTHORIZED
            }
        }
        assertEquals(public, winner?.origin)
    }

    @Test
    fun secondNicWinsOnlyWithTheExpectedIdentityAndRelayTicketsStayOnRelay() = runBlocking {
        val fp = "a".repeat(32)
        val hints = "&lan=http://192.168.1.1&lan2=http://10.2.2.3&lan3=http://example.org"
        val link = HostUrlPolicy.parsePairingUrl("https://dsh.example/pair#pair=test$hints&fp=$fp")!!
        assertEquals(2, link.lanHints.size)
        val match = LanFastProbe.racePairing(link) { origin, _ ->
            ProbeResult(true, 5L, fingerprint = if (origin == "http://10.2.2.3") fp else "foreign")
        }
        assertEquals("http://10.2.2.3/pair#pair=test", match.url)
        val relay = HostUrlPolicy.parsePairingUrl("https://relay.example/pair#v=1&ticket=test&key=k$hints")!!
        assertEquals(relay.url, LanFastProbe.racePairing(relay) { _, _ -> error("relay ticket") }.url)
    }

    @Test
    fun lanFastProbeReturnsUnknownAtDeadlineEvenWhenBlockingCallIgnoresCancel() = runBlocking {
        val release = CountDownLatch(1)
        val cancelled = CountDownLatch(1)
        val stuckCall = object : ProbeCall {
            override fun execute(): ProbeResult {
                release.await(5, TimeUnit.SECONDS)
                return ProbeResult(online = true, latencyMs = 5_000L)
            }

            override fun cancel() {
                cancelled.countDown()
            }
        }
        val startedAt = System.nanoTime()
        val result = LanFastProbe.executeWithDeadline(stuckCall, timeoutMs = 80L)
        val elapsedMs = (System.nanoTime() - startedAt) / 1_000_000L
        assertEquals(ProbeResult.UNKNOWN, result)
        assertTrue("deadline probe should not wait for stuck socket/DNS, took ${elapsedMs}ms", elapsedMs < 800L)
        assertTrue("cancel must be invoked on timeout", cancelled.await(1, TimeUnit.SECONDS))
        release.countDown()

        val fastCall = object : ProbeCall {
            override fun execute() = ProbeResult(online = true, latencyMs = 7L, fingerprint = "fp")
            override fun cancel() {}
        }
        assertEquals(ProbeResult(online = true, latencyMs = 7L, fingerprint = "fp"), LanFastProbe.executeWithDeadline(fastCall, 500L))
    }
}
