package com.winlin926.dshcarry.ui

import com.winlin926.dshcarry.engine.NetworkState
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRoute
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.net.HostUrlPolicy
import com.winlin926.dshcarry.net.LanPrefetcher
import com.winlin926.dshcarry.net.LanFastProbe
import com.winlin926.dshcarry.net.ProbeOutcome
import com.winlin926.dshcarry.net.ProbeResult
import com.winlin926.dshcarry.net.RouteAccess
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
        assertEquals(listOf(lan), LanEntryPolicy.selectCandidates(record, public, wifi))
        assertTrue(LanEntryPolicy.selectCandidates(record, lan, wifi).isEmpty())
        assertTrue(LanEntryPolicy.selectCandidates(record, "https://other.example", wifi).isEmpty())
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
        prefetcher.start("https://dsh.example", "http://192.168.8.176:43128", 1_000L)
        val handle = prefetcher.consume("https://dsh.example/", "http://192.168.8.176:43128/")
        assertNotNull(handle)
        val snapshot = handle!!.await()
        assertTrue(snapshot.result.online)
        assertEquals(12L, snapshot.result.latencyMs)
        assertEquals(25L, snapshot.elapsedMs)
        assertNull(prefetcher.consume("https://dsh.example", "http://192.168.8.176:43128"))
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
        prefetcher.start("https://dsh.example", "http://192.168.8.176:43128", 1_000L)
        clock.set(4_051L)
        assertNull(prefetcher.consume("https://dsh.example", "http://192.168.8.176:43128", maxAgeMs = 3_000L))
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
        prefetcher.start("https://dsh.example", "http://192.168.8.176:43128", 1_000L)
        assertNull(prefetcher.consume("https://other.example", "http://192.168.8.176:43128"))
        assertNull(prefetcher.consume("https://dsh.example", "http://192.168.8.176:43128"))

        prefetcher.start("https://dsh.example", "http://192.168.8.176:43128", 1_000L)
        assertNull(prefetcher.consume("https://dsh.example", "http://192.168.8.99:43128"))
        gate.complete(Unit)
        assertTrue(cancelled.get() || prefetcher.consume("https://dsh.example", "http://192.168.8.176:43128") == null)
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
        prefetcher.start("https://dsh.example", "http://192.168.8.176:43128", 1_000L)
        val handle = prefetcher.consume("https://dsh.example", "http://192.168.8.176:43128")
        assertNotNull(handle)
        val snapshot = handle!!.await()
        assertEquals(listOf(666L, 850L), budgets)
        assertEquals(ProbeOutcome.ONLINE, snapshot.result.outcome)
        assertEquals(180L, snapshot.elapsedMs)
    }

    @Test
    fun selectCandidatesOrdersHttpsAndPreferredFirstAndSupportsCellularVpn() {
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
            LanEntryPolicy.selectCandidates(record, pub, NetworkState("wifi", false)),
        )
        assertEquals(
            listOf(lanHttps, lanHttp1, lanHttp2),
            LanEntryPolicy.selectCandidates(record, pub, NetworkState("cellular", true)),
        )
        assertEquals(
            emptyList<String>(),
            LanEntryPolicy.selectCandidates(record, pub, NetworkState("cellular", false)),
        )
        assertEquals(
            listOf(lanHttp2, lanHttps, lanHttp1),
            LanEntryPolicy.selectCandidates(
                record.copy(preferredRouteOrigin = lanHttp2),
                pub,
                NetworkState("ethernet", false),
            ),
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
        val candidates = listOf(deadNic, spoofNic, unauthNic, goodNic)
        val startedAt = System.nanoTime()
        prefetcher.startCandidates("https://dsh.example", candidates, budgetMs = 2_000L)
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
    fun manualPublicPreferencePrefersPublicButKeepsLanAsTemporaryFallback() {
        val pub = "https://dsh.example"
        val relay = "https://relay.example"
        val lan = "http://192.168.1.50:43128"
        val lanHttps = "https://lan.example"
        val record = HostRecord(
            id = "h1",
            name = "desktop",
            origin = pub,
            kind = HostRecord.KIND_GATEWAY,
            fingerprint = "fp-1",
            routes = listOf(
                HostRoute(HostRouteType.PUBLIC, pub),
                HostRoute(HostRouteType.LAN, lan),
                HostRoute(HostRouteType.LAN, lanHttps),
            ),
            preferredRouteOrigin = pub,
        )
        // The canonical public route is tried first; LAN stays armed as the temporary fallback.
        assertTrue(LanEntryPolicy.prefersUpstreamEntry(record, pub, null))
        assertTrue(!LanEntryPolicy.prefersUpstreamEntry(record, pub, requestedEntryOrigin = lanHttps))
        assertEquals(listOf(lanHttps, lan), LanEntryPolicy.selectCandidates(record, pub, NetworkState("wifi", false)))
        // A preference for another live public route is ordered ahead of LAN and never rewritten.
        val preferredRelay = record.copy(
            routes = record.routes + HostRoute(HostRouteType.PUBLIC, relay),
            preferredRouteOrigin = relay,
        )
        assertTrue(!LanEntryPolicy.prefersUpstreamEntry(preferredRelay, pub, null))
        assertEquals(
            listOf(relay, lanHttps, lan),
            LanEntryPolicy.alternateEntries(preferredRelay, pub, NetworkState("wifi", false), null, null, { false }, { null }),
        )
        // While probing, the manual public preference wins over LAN; LAN stays the deferred fallback.
        val prefer = LanEntryPolicy.probePreference(preferredRelay, listOf(relay, lanHttps, lan))
        assertTrue(prefer(relay))
        assertTrue(!prefer(lanHttps))
        assertTrue(!prefer(lan))
        assertEquals(relay, preferredRelay.preferredRouteOrigin)
    }

    @Test
    fun stalePreferenceIsIgnoredAndLanStillFallsBack() {
        val pub = "https://dsh.example"
        val lan = "http://192.168.1.50:43128"
        val record = HostRecord(
            id = "h1",
            name = "desktop",
            origin = pub,
            kind = HostRecord.KIND_GATEWAY,
            fingerprint = "fp-1",
            routes = listOf(HostRoute(HostRouteType.PUBLIC, pub), HostRoute(HostRouteType.LAN, lan)),
            preferredRouteOrigin = "https://gone.example",
        )
        assertNull(LanEntryPolicy.livePreference(record))
        assertTrue(!LanEntryPolicy.prefersUpstreamEntry(record, pub, null))
        assertEquals(listOf(lan), LanEntryPolicy.selectCandidates(record, pub, NetworkState("wifi", false)))
        val pairedLan = record.copy(origin = lan, routes = emptyList())
        assertEquals(
            listOf(lan),
            LanEntryPolicy.alternateEntries(record, pub, NetworkState("wifi", false), null, null, { false }) {
                if (it == lan) pairedLan else null
            },
        )
        assertEquals(pub, LanEntryPolicy.publicFallbackOrigin(record, lan))
        assertEquals("https://gone.example", record.preferredRouteOrigin)
    }

    @Test
    fun preferredLanStillFallsBackToPublicUpstreamWhenLanCannotBeUsed() = runBlocking {
        val pub = "https://dsh.example"
        val lan = "https://lan.dsh.example"
        val record = HostRecord(
            id = "h1",
            name = "desktop",
            origin = pub,
            kind = HostRecord.KIND_GATEWAY,
            fingerprint = "fp-1",
            routes = listOf(HostRoute(HostRouteType.PUBLIC, pub), HostRoute(HostRouteType.LAN, lan)),
            preferredRouteOrigin = lan,
        )
        assertTrue(!LanEntryPolicy.prefersUpstreamEntry(record, pub, null))
        val candidates = LanEntryPolicy.alternateEntries(record, pub, NetworkState("wifi", false), null, null, { false }, { null })
        assertEquals(listOf(lan), candidates)
        // An offline or unauthorized LAN candidate yields no winner; the session then loads the public canonical.
        val offline = LanFastProbe.probeParallel(candidates, record.fingerprint, budgetMs = 200L, probeFn = { _, _ -> ProbeResult.OFFLINE })
        assertNull(offline)
        val unauthorized = LanFastProbe.probeParallel(candidates, record.fingerprint, budgetMs = 200L, probeFn = { _, _ -> ProbeResult(true, 5L, fingerprint = "fp-1") }) { false }
        assertNull(unauthorized)
        assertEquals(lan, record.preferredRouteOrigin)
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
            LanEntryPolicy.alternateEntries(record, lan, wifi, null, null, { false }, { null }),
        )
        // No manual pin: concurrent LAN and PUBLIC probes race by real latency, arrival order wins.
        val fastest = LanEntryPolicy.probePreference(record, listOf(otherLan, pub))
        assertTrue(fastest(otherLan))
        assertTrue(fastest(pub))
        val pinnedLan = LanEntryPolicy.probePreference(record.copy(preferredRouteOrigin = otherLan), listOf(otherLan, pub))
        assertTrue(pinnedLan(otherLan))
        assertTrue(!pinnedLan(pub))
        val cellular = LanEntryPolicy.probePreference(record.copy(preferredRouteOrigin = otherLan), listOf(pub))
        assertTrue(cellular(pub))
    }

    @Test
    fun onlyDefiniteAuthorizationRejectionsBecomeTheUnauthorizedFallbackForALanCanonical() {
        val lan = "http://192.168.1.10:43128"
        val pub = "https://dsh.example"
        val relay = "https://relay.example"
        assertTrue(LanEntryPolicy.isAuthorizationRejection(RouteAccess.AuthCheckResult.UNAUTHORIZED))
        assertTrue(LanEntryPolicy.isAuthorizationRejection(RouteAccess.AuthCheckResult.REVOKED))
        assertTrue(!LanEntryPolicy.isAuthorizationRejection(RouteAccess.AuthCheckResult.TRANSIENT_ERROR))
        assertTrue(!LanEntryPolicy.isAuthorizationRejection(RouteAccess.AuthCheckResult.AUTHORIZED))
        // Probe failures and transient auth errors never enter the rejected list, so they stay on upstream.
        assertNull(LanEntryPolicy.unauthorizedFallback(canonicalIsLan = true, rejected = emptyList(), requestedEntryOrigin = pub))
        // A reachable public entry rejected by the server is kept for a LAN canonical...
        assertEquals(pub, LanEntryPolicy.unauthorizedFallback(canonicalIsLan = true, rejected = listOf(pub), requestedEntryOrigin = null))
        // ...and an explicit entry the user picked is preferred when several were rejected.
        assertEquals(relay, LanEntryPolicy.unauthorizedFallback(canonicalIsLan = true, rejected = listOf(pub, relay), requestedEntryOrigin = relay))
        // A public canonical stays authoritative and is never replaced by a rejected LAN entry.
        assertNull(LanEntryPolicy.unauthorizedFallback(canonicalIsLan = false, rejected = listOf(lan, pub), requestedEntryOrigin = lan))
        assertTrue(!LanEntryPolicy.isLanOrigin(HostRecord("h", "PC", pub, HostRecord.KIND_GATEWAY, "fp"), pub))
        assertTrue(LanEntryPolicy.isLanOrigin(HostRecord("h", "PC", lan, HostRecord.KIND_LAN, "fp"), lan))
    }

    @Test
    fun publicFallbackAnsweringFirstWaitsForLocalLanCandidateAndWinsWhenLanIsRejected() = runBlocking {
        val lan = "http://192.168.1.10:43128"
        val pub = "https://dsh.example"
        fun prefetcher() = LanPrefetcher(
            dispatcher = Dispatchers.Default,
            probeFn = { origin, _ ->
                if (origin == pub) ProbeResult(online = true, latencyMs = 5L, fingerprint = "fp-1")
                else {
                    delay(80L)
                    ProbeResult(online = true, latencyMs = 60L, fingerprint = "fp-1")
                }
            },
        )
        val first = prefetcher()
        first.startCandidates(pub, listOf(lan, pub), 1_000L)
        val lanHandle = first.consumeCandidates(pub, listOf(lan, pub))!!
        assertEquals(lan, lanHandle.awaitFirstMatch(expectedFingerprint = "fp-1", prefer = { it == lan })?.origin)

        val second = prefetcher()
        second.startCandidates(pub, listOf(lan, pub), 1_000L)
        val pubHandle = second.consumeCandidates(pub, listOf(lan, pub))!!
        val winner = pubHandle.awaitFirstMatch(expectedFingerprint = "fp-1", prefer = { it == lan }) { it == pub }
        assertEquals(pub, winner?.origin)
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
        val candidates = LanEntryPolicy.launchCandidates(host, public, NetworkState("wifi", false), null, null, { false }, { null })
        assertEquals(listOf(lan, public), candidates)
        val checkingLan = CompletableDeferred<Unit>()
        val winner = withTimeoutOrNull(1500L) {
            LanFastProbe.probeParallel(candidates, "known", probeFn = { origin, _ ->
                if (origin == public) checkingLan.await()
                ProbeResult(true, 5L, fingerprint = "known")
            }) { origin ->
                if (origin == lan) {
                    checkingLan.complete(Unit)
                    delay(5000L)
                }
                true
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
}
