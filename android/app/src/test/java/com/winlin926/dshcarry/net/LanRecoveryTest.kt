package com.winlin926.dshcarry.net

import com.winlin926.dshcarry.data.decodeHosts
import com.winlin926.dshcarry.data.encodeHosts
import com.winlin926.dshcarry.engine.NetworkState
import com.winlin926.dshcarry.model.ConnectionMode
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRoute
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.model.RouteRequest
import com.winlin926.dshcarry.ui.ConnectionPolicy
import java.net.InetAddress
import kotlinx.coroutines.runBlocking
import org.junit.Assert.*
import org.junit.Test

class LanRecoveryTest {
    private val wifi = NetworkState("wifi", false)
    private val old = "http://192.168.8.12:43128"
    private val moved = "http://192.168.9.13:59395"
    private val host = HostRecord("phone", "PC", old, "gateway", "known")
    private val secret = "device01." + "a".repeat(43)

    @Test fun acceptsOnlyTheExpectedPeerReplyAndUsesItsActualPrivateAddress() {
        val query = "dsh-carry/1 " + "1".repeat(32)
        fun parse(reply: String, ip: String = "192.168.9.13") =
            LanDiscovery.candidate(query, "known", reply, InetAddress.getByName(ip))
        assertEquals(moved, parse("$query known 59395"))
        assertNull(parse("$query different 59395"))
        assertNull(parse("old known 59395"))
        assertNull(parse("$query known 0"))
        assertNull(parse("$query known 59395 other"))
        assertNull(parse("$query known 59395", "127.0.0.1"))
        assertNull(parse("$query known 59395", "203.0.113.1"))
    }

    @Test fun singleAddressLaunchProbesBeforeNavigatingAndPersistsASeparateRecoveryAddress() {
        val plan = ConnectionPolicy.launchProbeBudgets(host, old, wifi, null, null, { false }, { null })
        assertEquals(setOf(old), plan.keys)
        val updated = host.copy(recoveredLan = moved)
        val saved = decodeHosts(encodeHosts(listOf(updated)))!!.getValue(old)
        assertEquals(updated, saved)
        assertTrue(saved.canResume(host, moved))
        assertEquals(moved, saved.allowedRoutes.first().origin)
        assertTrue(saved.copy(mode = ConnectionMode.PUBLIC_ONLY).allowedRoutes.isEmpty())
    }

    @Test fun requiresAComputerIdentityAndLocalPermission() {
        assertNull(LanRecovery.identity(host, NetworkState("cellular", false)))
        assertNull(LanRecovery.identity(host.copy(mode = ConnectionMode.PUBLIC_ONLY), wifi))
        assertEquals("known", LanRecovery.identity(host.copy(mode = ConnectionMode.LAN_ONLY), wifi))
        val relay = host.copy(kind = HostRecord.KIND_SERVICE)
        assertNull(LanRecovery.identity(relay, wifi))
        assertEquals("pc", LanRecovery.identity(relay.copy(computerFingerprint = "pc"), wifi))
    }

    @Test fun manualLanSwitchUsesTheRequestedRoutesButDoesNotCommitTheModeDuringDiscovery() {
        val original = host.copy(origin = "https://pc.example", mode = ConnectionMode.PUBLIC_ONLY,
            computerFingerprint = "known")
        val request = RouteRequest(original, ConnectionMode.LAN_ONLY)
        val saved = mapOf(original.origin to original)
        assertNull(LanRecovery.identity(original, wifi))
        assertEquals("known", LanRecovery.identity(request.host, wifi))
        assertNull(RouteRequest(original).owner(saved, moved, discovering = true))
        assertEquals(original, request.owner(saved, moved, discovering = true))
        assertNull(request.owner(saved, moved))
        val found = original.copy(recoveredLan = moved)
        val records = mapOf(found.origin to found)
        assertEquals(ConnectionMode.PUBLIC_ONLY, request.owner(records, moved)?.mode)
        assertNull(request.owner(records, original.origin))
        assertNull(request.owner(mapOf(found.origin to found.copy(mode = ConnectionMode.AUTO)), moved))
        assertNull(request.owner(records + (moved to host.copy(origin = moved, id = "other")), moved))
        val retry = RouteRequest(found, ConnectionMode.LAN_ONLY)
        val targets = ConnectionPolicy.alternateEntries(retry.host, found.origin, wifi, null, null, { false }, records::get)
        assertEquals(listOf(moved), targets)
        var writes = 0
        val access = RouteAccess.prepare(retry.host, moved, null,
            grant = { _, target -> assertNull(target); secret },
            cookies = { error("no public cookie") },
            verify = { address, value -> address == moved && value == secret },
            setOriginCookie = { address, _, _ -> writes++; retry.owner(records, address) != null })
        assertEquals(0, writes)
        assertEquals(RouteAccess.AuthCheckResult.AUTHORIZED, access.activate())
        assertEquals(1, writes)
    }

    @Test fun rejectsMirroredPublicCookiesAndMissingOrExpiredGrants() {
        val gateway = host.copy(origin = "https://pc.example", routes = listOf(HostRoute(HostRouteType.LAN, old)))
        assertTrue(RouteAccess.recoveryCredentials(gateway, null) { "dsh_rc=$secret" }.isEmpty())
        assertTrue(RouteAccess.recoveryCredentials(host, null) { "dsh_rc=invalid" }.isEmpty())
        assertEquals(listOf(secret), RouteAccess.recoveryCredentials(gateway, null) { if (it == old) "dsh_rc=$secret" else null })
        val bound = gateway.copy(computerFingerprint = "known", recoveredLan = moved)
        for (target in listOf(old, moved)) {
            val denied = RouteAccess.prepare(bound, target, null,
                grant = { _, _ -> null }, cookies = { error("no cookie fallback") },
                setOriginCookie = { _, _, _ -> error("no write without a valid grant") })
            assertEquals(RouteAccess.AuthCheckResult.UNAUTHORIZED, denied.activate())
        }
        val access = RouteAccess.proveLan(moved, listOf(secret), { _, _, _ -> error("no write on false proof") },
            verify = { _, _ -> false })
        assertEquals(RouteAccess.AuthCheckResult.UNAUTHORIZED, access.activate())
    }

    @Test fun rediscoveryRunsOnlyAfterLosingTheActiveRouteEvenWithNoAlternatives() = runBlocking {
        var attempts = 0
        suspend fun choose(probe: ProbeResult) = ConnectionPolicy.chooseForSession(
            old, emptyList(), host::fingerprintFor, { null }, { error("no alternatives") },
            probes = LanPrefetcher(probeFn = { _, _ -> probe }),
            rediscover = { attempts++; ParallelProbeMatch(moved, ProbeResult(true, 12, fingerprint = "known"), 18) },
        )
        assertNull(choose(ProbeResult(true, 20, fingerprint = "known")))
        assertEquals(0, attempts)
        assertEquals(moved, choose(ProbeResult.OFFLINE)?.origin)
        assertEquals(1, attempts)
    }
}
