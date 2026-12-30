package com.winlin926.dshcarry.net

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetAddress
import java.net.ServerSocket
import java.util.Collections
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

class HostProbeClientTest {
    private fun HostProbeClient.probe(origin: String): ProbeResult {
        var value: ProbeResult? = null
        val batch = probeAll(listOf(origin)) { _, result -> value = result }
        assertTrue(batch.await(15_000))
        return checkNotNull(value)
    }

    private data class RawResponse(
        val status: Int,
        val headers: Map<String, String> = emptyMap(),
        val body: String = "",
        val beforeBody: (() -> Unit)? = null,
    )

    /** Minimal loopback HTTP/1.1 server on a plain ServerSocket (android.jar hides jdk.httpserver). */
    private class LocalHttpServer(private val handler: (String) -> RawResponse) : AutoCloseable {
        private val socket = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
        val origin: String = "http://127.0.0.1:${socket.localPort}"

        @Volatile
        private var running = true

        private val thread = Thread({
            while (running) {
                val client = try {
                    socket.accept()
                } catch (_: Exception) {
                    break
                }
                try {
                    client.soTimeout = 5000
                    val reader = client.getInputStream().bufferedReader(Charsets.UTF_8)
                    val requestLine = reader.readLine() ?: ""
                    while (true) {
                        val line = reader.readLine() ?: break
                        if (line.isEmpty()) break
                    }
                    val response = handler(requestLine)
                    val body = response.body.toByteArray(Charsets.UTF_8)
                    val out = client.getOutputStream()
                    val head = buildString {
                        append("HTTP/1.1 ${response.status} ${reason(response.status)}\r\n")
                        append("Content-Length: ${body.size}\r\n")
                        append("Connection: close\r\n")
                        for ((name, value) in response.headers) append("$name: $value\r\n")
                        append("\r\n")
                    }
                    out.write(head.toByteArray(Charsets.US_ASCII))
                    response.beforeBody?.invoke()
                    if (!requestLine.startsWith("HEAD ") && response.status != 204 && body.isNotEmpty()) out.write(body)
                    out.flush()
                } catch (_: Exception) {
                    // Timeouts/disconnects from the client are expected in negative tests.
                } finally {
                    try {
                        client.close()
                    } catch (_: Exception) {
                        // Ignore close failures.
                    }
                }
            }
        }, "host-probe-test-server").apply {
            isDaemon = true
            start()
        }

        private fun reason(status: Int): String = when (status) {
            200 -> "OK"
            204 -> "No Content"
            302 -> "Found"
            400 -> "Bad Request"
            404 -> "Not Found"
            500 -> "Internal Server Error"
            503 -> "Service Unavailable"
            else -> "Status"
        }

        override fun close() {
            running = false
            try {
                socket.close()
            } catch (_: Exception) {
                // Ignore close failures.
            }
            thread.interrupt()
            try {
                thread.join(1000)
            } catch (_: InterruptedException) {
                Thread.currentThread().interrupt()
            }
        }
    }

    private fun withServer(handler: (String) -> RawResponse, block: (String) -> Unit) {
        val server = LocalHttpServer(handler)
        try {
            block(server.origin)
        } finally {
            server.close()
        }
    }

    @Test
    fun onlineRequiresIdentityAndMeasuresOnePositiveRoundTripOnTheDiscoveryRequest() {
        val requests = Collections.synchronizedList(mutableListOf<String>())
        withServer({ requestLine ->
            requests.add(requestLine.split(" ").take(2).joinToString(" "))
            RawResponse(200, mapOf("Content-Type" to "application/json"), """{"name":"probe-test","node":{"fingerprint":"expected"}}""")
        }) { origin ->
            val client = HostProbeClient()
            try {
                val result = client.probe(origin)
                assertTrue(result.matches("expected"))
                assertEquals("probe-test", result.discovery?.getString("name"))
                assertFalse(result.matches("different"))
                assertFalse(result.matches(null))
                val latency = result.latencyMs
                assertNotNull("online probes must report latency", latency)
                assertTrue("latency must be positive", latency!! > 0L)
                assertEquals(listOf("GET /.well-known/dsh-remote"), requests.toList())
            } finally {
                client.close()
            }
        }
    }

    @Test
    fun slowMetadataIsVerifiedButDoesNotInflateLatency() {
        withServer({ RawResponse(200, body = """{"fingerprint":"pc"}""", beforeBody = { Thread.sleep(200) }) }) { origin ->
            val start = System.nanoTime()
            val result = HttpProbeCall(origin, 2000, 2000).execute()
            val wallMs = (System.nanoTime() - start) / 1_000_000L
            assertTrue(result.matches("pc"))
            assertTrue("body time must stay outside latency", wallMs - result.latencyMs!! >= 150)
        }
    }

    @Test
    fun wakeSpikeConfirmsOnceWithHeadAndReportsWarmLatency() {
        val requests = Collections.synchronizedList(mutableListOf<String>())
        withServer({ requestLine ->
            val methodPath = requestLine.split(" ").take(2).joinToString(" ")
            requests.add(methodPath)
            if (methodPath.startsWith("GET ")) {
                Thread.sleep(90)
                RawResponse(200, mapOf("Content-Type" to "application/json"), """{"name":"probe-test","node":{"fingerprint":"pc"}}""")
            } else {
                RawResponse(200, mapOf("Content-Type" to "application/json"))
            }
        }) { origin ->
            val result = HttpProbeCall(origin, 2000, 2000).execute()
            assertTrue(result.matches("pc"))
            assertEquals(listOf("GET /.well-known/dsh-remote", "HEAD /.well-known/dsh-remote"), requests.toList())
            assertNotNull(result.latencyMs)
            assertTrue("warm HEAD sample should replace wake spike, got ${result.latencyMs}", result.latencyMs!! < 60L)
        }
    }

    @Test
    fun alternateRoutesRequireIdentityAndAuthenticatedPing() {
        for (body in listOf("{}", "not JSON", """{"node":{"fingerprint":3}}""", "x".repeat(65537))) {
            withServer({ RawResponse(200, body = body) }) { origin ->
                assertFalse(HttpProbeCall(origin, 1000, 1000).execute().online)
            }
        }
        for (status in listOf(200, 204, 302, 403, 502)) {
            withServer({ request ->
                if (request.startsWith("GET /rc/ping ")) RawResponse(status) else RawResponse(400)
            }) { origin ->
                assertEquals(status == 204, RouteAccess.authorized(origin, "dsh_rc=fixture"))
            }
        }
        withServer({ RawResponse(403, mapOf("X-DSH-Access" to "revoked")) }) { origin ->
            assertEquals(RouteAccess.AuthCheckResult.REVOKED, RouteAccess.checkAuthorization(origin, "dsh_rc=fixture"))
        }
        withServer({ RawResponse(403) }) { origin ->
            assertEquals(RouteAccess.AuthCheckResult.UNAUTHORIZED, RouteAccess.checkAuthorization(origin, "dsh_rc=fixture"))
        }
        withServer({ RawResponse(503) }) { origin ->
            assertEquals(RouteAccess.AuthCheckResult.TRANSIENT_ERROR, RouteAccess.checkAuthorization(origin, "dsh_rc=fixture"))
        }
    }

    @Test
    fun emptySuccessIsNotDiscovery() {
        withServer({ RawResponse(204) }) { origin ->
            val client = HostProbeClient()
            try {
                val result = client.probe(origin)
                assertFalse(result.online)
            } finally {
                client.close()
            }
        }
    }

    @Test
    fun non2xxResponsesAreOffline() {
        for (code in listOf(400, 404, 500, 503)) {
            withServer({ RawResponse(code, body = "nope") }) { origin ->
                val client = HostProbeClient()
                try {
                    val result = client.probe(origin)
                    assertFalse("HTTP $code must be offline", result.online)
                    assertNull("offline probes must not report latency", result.latencyMs)
                } finally {
                    client.close()
                }
            }
        }
    }

    @Test
    fun redirectsAreRejectedAndNeverFollowed() {
        val targetHits = AtomicInteger(0)
        withServer({
            targetHits.incrementAndGet()
            RawResponse(200, body = "{}")
        }) { targetOrigin ->
            val redirectHits = AtomicInteger(0)
            withServer({
                redirectHits.incrementAndGet()
                RawResponse(302, mapOf("Location" to "$targetOrigin/.well-known/dsh-remote"))
            }) { redirectOrigin ->
                val client = HostProbeClient()
                try {
                    val result = client.probe(redirectOrigin)
                    assertFalse("3xx must not count as online", result.online)
                    assertNull(result.latencyMs)
                    assertEquals("redirecting host should be asked once", 1, redirectHits.get())
                    assertEquals("redirect target must never be contacted", 0, targetHits.get())
                } finally {
                    client.close()
                }
            }
        }
    }

    @Test
    fun invalidOriginsAreRejectedBeforeAnyTransportCall() {
        val opened = AtomicInteger(0)
        val transport = ProbeTransport { _, _, _ ->
            opened.incrementAndGet()
            object : ProbeCall {
                override fun execute(): ProbeResult = ProbeResult(online = true, latencyMs = 1L)
                override fun cancel() = Unit
            }
        }
        val client = HostProbeClient(transport = transport)
        try {
            val invalid = listOf(
                "file:///etc/passwd",
                "javascript:alert(1)",
                "https://user:pass@example.com",
                "https://",
                "",
                "   ",
            )
            for (raw in invalid) {
                val result = client.probe(raw)
                assertFalse("must reject: $raw", result.online)
                assertNull(result.latencyMs)
            }
            assertEquals("invalid origins must not reach the transport", 0, opened.get())

            val delivered = Collections.synchronizedMap(LinkedHashMap<String, ProbeResult>())
            val batch = client.probeAll(invalid) { origin, result -> delivered[origin] = result }
            assertTrue(batch.await(2000))
            assertEquals(0, opened.get())
            assertEquals(invalid.size, delivered.size)
            assertTrue(delivered.values.all { !it.online && it.latencyMs == null })
        } finally {
            client.close()
        }
    }

    @Test
    fun publicCleartextHttpReachesTransport() {
        val opened = mutableListOf<String>()
        val transport = ProbeTransport { origin, _, _ ->
            opened.add(origin)
            object : ProbeCall {
                override fun execute(): ProbeResult = ProbeResult(online = true, latencyMs = 3L)
                override fun cancel() = Unit
            }
        }
        val client = HostProbeClient(transport = transport)
        try {
            assertTrue(client.probe("http://example.com:8080/path").online)
            assertEquals(listOf("http://example.com:8080"), opened)
        } finally {
            client.close()
        }
    }

    @Test
    fun refusedConnectionIsOffline() {
        val port = ServerSocket(0).use { it.localPort }
        val client = HostProbeClient(connectTimeoutMs = 1000, readTimeoutMs = 1000)
        try {
            val result = client.probe("http://127.0.0.1:$port")
            assertFalse(result.online)
            assertNull(result.latencyMs)
        } finally {
            client.close()
        }
    }

    @Test
    fun silentServerTimesOutAsUnknown() {
        withServer({
            Thread.sleep(1200)
            RawResponse(200, body = "{}")
        }) { origin ->
            val client = HostProbeClient(readTimeoutMs = 250)
            try {
                val startedAt = System.nanoTime()
                val result = client.probe(origin)
                val elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startedAt)
                assertFalse(result.online)
                assertNull(result.latencyMs)
                assertEquals(ProbeOutcome.UNKNOWN, result.outcome)
                assertTrue("probe should give up near its timeout, took ${elapsedMs}ms", elapsedMs < 1100)
            } finally {
                client.close()
            }
        }
    }

    @Test
    fun defaultTimeoutAllowsSlowPublicTunnelResponse() {
        withServer({
            // Public tunnel + cold TLS was measured at 1.5-8.1s from a phone; the old 2.5s default failed here.
            Thread.sleep(2800)
            RawResponse(200, body = """{"name":"slow-public-host","fingerprint":"expected"}""")
        }) { origin ->
            val client = HostProbeClient()
            try {
                val result = client.probe(origin)
                assertTrue("2.8s response must stay online with default budgets", result.online)
                assertEquals(ProbeOutcome.ONLINE, result.outcome)
                assertNotNull(result.latencyMs)
                assertTrue("measured latency should include the slow response", result.latencyMs!! >= 2500L)
            } finally {
                client.close()
            }
        }
    }

    @Test
    fun defaultBudgetsAreFiveSecondsConnectAndTenSecondsRead() {
        assertEquals(5000, HostProbeClient.DEFAULT_CONNECT_TIMEOUT_MS)
        assertEquals(10000, HostProbeClient.DEFAULT_READ_TIMEOUT_MS)
        val seen = AtomicReference<Pair<Int, Int>>()
        val transport = ProbeTransport { _, connectMs, readMs ->
            seen.set(connectMs to readMs)
            object : ProbeCall {
                override fun execute(): ProbeResult = ProbeResult(online = true, latencyMs = 1L)
                override fun cancel() = Unit
            }
        }
        val client = HostProbeClient(transport = transport, connectTimeoutMs = 4321, readTimeoutMs = 8765)
        try {
            assertTrue(client.probe("https://example.com").online)
            assertEquals(4321 to 8765, seen.get())
        } finally {
            client.close()
        }
    }

    @Test
    fun batchProbesConcurrentlyWithBoundedParallelismAndNormalizedOrigins() {
        val active = AtomicInteger(0)
        val maxActive = AtomicInteger(0)
        val seenOrigins = Collections.synchronizedSet(HashSet<String>())
        val transport = ProbeTransport { origin, _, _ ->
            seenOrigins.add(origin)
            object : ProbeCall {
                override fun execute(): ProbeResult {
                    val now = active.incrementAndGet()
                    maxActive.updateAndGet { maxOf(it, now) }
                    try {
                        Thread.sleep(60)
                    } finally {
                        active.decrementAndGet()
                    }
                    return ProbeResult(online = true, latencyMs = 7L)
                }

                override fun cancel() = Unit
            }
        }
        val client = HostProbeClient(transport = transport, maxConcurrency = 2)
        try {
            val origins = (1..6).map { "http://127.0.0.1:${40000 + it}" } + "HTTP://127.0.0.1:40007/"
            val results = Collections.synchronizedMap(LinkedHashMap<String, ProbeResult>())
            val batch = client.probeAll(origins) { origin, result -> results[origin] = result }
            assertTrue(batch.await(5000))
            assertTrue(batch.isDone)
            assertEquals(origins.toSet(), results.keys.toSet())
            assertTrue(results.values.all { it.online && it.latencyMs == 7L })
            assertEquals(7, seenOrigins.size)
            assertTrue("normalized origin expected, saw $seenOrigins", seenOrigins.contains("http://127.0.0.1:40007"))
            assertTrue("probes should overlap, max active was ${maxActive.get()}", maxActive.get() >= 2)
            assertTrue("parallelism must stay bounded, saw ${maxActive.get()}", maxActive.get() <= 2)
        } finally {
            client.close()
        }
    }

    @Test
    fun cancelSuppressesCallbacksAndUnblocksInFlightCalls() {
        val started = CountDownLatch(2)
        val release = CountDownLatch(1)
        val cancelCount = AtomicInteger(0)
        val transport = ProbeTransport { _, _, _ ->
            object : ProbeCall {
                override fun execute(): ProbeResult {
                    started.countDown()
                    release.await(3, TimeUnit.SECONDS)
                    return ProbeResult(online = true, latencyMs = 3L)
                }

                override fun cancel() {
                    cancelCount.incrementAndGet()
                    release.countDown()
                }
            }
        }
        val client = HostProbeClient(transport = transport, maxConcurrency = 2)
        try {
            val delivered = AtomicInteger(0)
            val origins = (1..6).map { "http://127.0.0.1:${41000 + it}" }
            val batch = client.probeAll(origins) { _, _ -> delivered.incrementAndGet() }
            assertTrue("two probes should be in flight", started.await(2, TimeUnit.SECONDS))
            batch.cancel()
            assertTrue(batch.isCancelled)
            assertTrue("cancelled batch must unwind", batch.await(2000))
            Thread.sleep(100)
            assertEquals("cancelled batch must not deliver results", 0, delivered.get())
            assertEquals("only in-flight calls are opened and cancelled", 2, cancelCount.get())
        } finally {
            client.close()
        }
    }

    @Test
    fun cancellingScreenProbesStopsAllBatchesAndAllowsANewRefresh() {
        val started = CountDownLatch(2)
        val delivered = Collections.synchronizedList(mutableListOf<String>())
        val transport = ProbeTransport { origin, _, _ ->
            object : ProbeCall {
                val release = CountDownLatch(1)

                override fun execute(): ProbeResult {
                    if (origin != "https://fresh.example") {
                        started.countDown()
                        release.await(3, TimeUnit.SECONDS)
                    }
                    return ProbeResult(online = true, latencyMs = 12L)
                }

                override fun cancel() = release.countDown()
            }
        }
        HostProbeClient(transport, maxConcurrency = 2).use { client ->
            fun check(origin: String) = client.probeAll(listOf(origin)) { url, _ -> delivered.add(url) }
            val a = check("https://first.example")
            val b = check("https://second.example")
            assertTrue(started.await(2, TimeUnit.SECONDS))
            client.cancelAll()
            assertTrue(a.await(2000) && b.await(2000))
            assertTrue(a.isCancelled && b.isCancelled)
            assertTrue(check("https://fresh.example").await(2000))
            assertEquals(listOf("https://fresh.example"), delivered)
        }
    }

    @Test
    fun closeCancelsActiveBatchAndRejectsFurtherWork() {
        val started = CountDownLatch(1)
        val release = CountDownLatch(1)
        val cancelCount = AtomicInteger(0)
        val transport = ProbeTransport { _, _, _ ->
            object : ProbeCall {
                override fun execute(): ProbeResult {
                    started.countDown()
                    release.await(3, TimeUnit.SECONDS)
                    return ProbeResult(online = true, latencyMs = 1L)
                }

                override fun cancel() {
                    cancelCount.incrementAndGet()
                    release.countDown()
                }
            }
        }
        val client = HostProbeClient(transport = transport, maxConcurrency = 2)
        val delivered = AtomicInteger(0)
        val batch = client.probeAll((1..4).map { "http://127.0.0.1:${42000 + it}" }) { _, _ -> delivered.incrementAndGet() }
        assertTrue(started.await(2, TimeUnit.SECONDS))
        client.close()
        assertTrue(batch.isCancelled)
        assertTrue("closed client must unwind its active batch", batch.await(2000))
        assertTrue(cancelCount.get() >= 1)
        val after = client.probeAll(listOf("http://127.0.0.1:43000")) { _, _ -> delivered.incrementAndGet() }
        assertTrue(after.isCancelled)
        assertTrue(after.await(500))
        assertEquals(0, delivered.get())

        val emptyClient = HostProbeClient(transport = transport)
        try {
            val empty = emptyClient.probeAll(emptyList()) { _, _ -> delivered.incrementAndGet() }
            assertTrue(empty.isDone)
            assertTrue(empty.await(100))
        } finally {
            emptyClient.close()
        }
    }
}
