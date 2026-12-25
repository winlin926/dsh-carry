package com.winlin926.dshcarry.ui

import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRoute
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.net.LanPrefetcher
import com.winlin926.dshcarry.net.ProbeOutcome
import com.winlin926.dshcarry.net.ProbeResult
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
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
    fun lanFastEntryIsOnlySelectedOnWifiWithARememberedLanRoute() {
        val public = "https://dsh.example"
        val lan = "http://192.168.8.176:43128"
        val record = HostRecord(
            id = "h1",
            name = "desktop",
            origin = public,
            kind = HostRecord.KIND_GATEWAY,
            routes = listOf(HostRoute(HostRouteType.PUBLIC, public), HostRoute(HostRouteType.LAN, lan)),
        )
        assertEquals(lan, LanEntryPolicy.select(record, public, "wifi"))
        assertNull(LanEntryPolicy.select(record, public, "cellular"))
        assertNull(LanEntryPolicy.select(record, public, "ethernet"))
        assertNull(LanEntryPolicy.select(record, public, "wifi", pairingLaunch = true))
        assertNull(LanEntryPolicy.select(record, lan, "wifi"))
        assertNull(LanEntryPolicy.select(record, "https://other.example", "wifi"))
        assertNull(LanEntryPolicy.select(record.copy(routes = listOf(HostRoute(HostRouteType.PUBLIC, public))), public, "wifi"))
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
}
