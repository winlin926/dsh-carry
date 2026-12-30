package com.winlin926.dshcarry.ui

import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.RouteHealth
import com.winlin926.dshcarry.model.RouteProbe
import com.winlin926.dshcarry.net.HostProbeClient
import com.winlin926.dshcarry.net.ProbeCall
import com.winlin926.dshcarry.net.ProbeResult
import com.winlin926.dshcarry.net.ProbeTransport
import com.winlin926.dshcarry.net.RouteSamples
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

class RouteProbesTest {
    private val origin = "https://host.example"
    private val host = HostRecord("h1", "Office", origin, HostRecord.KIND_GATEWAY, "pc")

    @Test
    fun reProbesOnCurrentNetworkInsteadOfStickingInCheckingWhenNetworkChangesMidFlightOrOnExpiry() {
        var now = 100L
        var network: Long? = 1L
        val samples = RouteSamples { now }.apply {
            onNetwork(1L)
            record(host, origin, RouteProbe(RouteHealth.ONLINE, 20L, "pc"))
        }
        val attempts = AtomicInteger(0)
        val firstStarted = CountDownLatch(1)
        val allowFirst = CountDownLatch(1)
        val transport = ProbeTransport { _, _, _ ->
            object : ProbeCall {
                override fun execute(): ProbeResult {
                    return when (attempts.incrementAndGet()) {
                        1 -> {
                            firstStarted.countDown()
                            allowFirst.await(2, TimeUnit.SECONDS)
                            ProbeResult(online = true, latencyMs = 15L, fingerprint = "pc")
                        }
                        2 -> ProbeResult(online = true, latencyMs = 31L, fingerprint = "pc")
                        else -> ProbeResult(online = true, latencyMs = 44L, fingerprint = "pc")
                    }
                }
                override fun cancel() = allowFirst.countDown()
            }
        }
        val delayed = mutableListOf<Pair<Long, () -> Unit>>()
        val posted = ConcurrentLinkedQueue<() -> Unit>()
        fun drain() {
            while (true) {
                val task = posted.poll() ?: break
                task()
            }
        }
        HostProbeClient(transport).use { client ->
            val probes = RouteProbes(
                currentNetwork = { network },
                client = client,
                samples = samples,
                clock = { now },
                post = { task -> posted.add(task) },
                postDelayed = { task, delay -> delayed.add(delay to task) },
                clearPosts = { delayed.clear(); posted.clear() },
            )
            // 1) Borrowed sample expires after network handle changed without cancelling.
            probes.start(listOf(host), fresh = false)
            assertEquals(20L, probes.view(host).fastest?.latencyMs)
            assertEquals(1, delayed.size)
            network = 2L
            now += RouteSamples.FRESH_MS
            delayed.removeAt(0).second()
            assertEquals(RouteHealth.CHECKING, probes.view(host).overall)
            assertEquals(true, firstStarted.await(2, TimeUnit.SECONDS))
            // 2) Network handle changes again while attempt #1 is in flight -> re-probes on network 3.
            network = 3L
            allowFirst.countDown()
            // Wait for attempt #1's post, run it (triggers attempt #2 on network 3), then drain attempt #2.
            val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(3)
            while (probes.checking && System.nanoTime() < deadline) {
                drain()
                Thread.sleep(10)
            }
            assertFalse("route must not stick in CHECKING", probes.checking)
            assertEquals(RouteHealth.ONLINE, probes.view(host).overall)
            assertEquals(31L, probes.view(host).fastest?.latencyMs)
            assertEquals(2, attempts.get())
            assertEquals(31L, samples.read(host, origin)?.probe?.latencyMs)
            probes.close()
        }
    }
}
