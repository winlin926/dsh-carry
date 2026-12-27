package com.winlin926.dshcarry.ui

import com.winlin926.dshcarry.engine.NetworkState
import com.winlin926.dshcarry.model.ConnectionMode
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRoute
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.net.ProbeResult
import com.winlin926.dshcarry.net.RouteAccess.AuthCheckResult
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
    ))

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
        val second = "https://second.example"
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
            val checks = mutableListOf<String>()
            val choice = ConnectionPolicy.chooseForSession(
                active, listOf(authorized, home, other), { "known" }, { null },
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
            assertEquals(ConnectionPolicy.Choice(authorized, 5L, ConnectionPolicy.Reason.FASTER), choice)
        }
    }

    @Test fun aSingleSpikeOrAFasterWebRtcChannelPreventsNavigation() = runBlocking {
        suspend fun compare(direct: Long? = null): ConnectionPolicy.Choice? {
            var samples = 0
            return ConnectionPolicy.chooseForSession(
                public, listOf(lan), { "known" }, { direct },
                probe = { origin ->
                    val ms = if (origin == public) 40L else if (++samples == 1) 5L else 60L
                    ProbeResult(true, ms, fingerprint = "known")
                },
                authorize = { error("must not touch credentials") },
            ).also { assertEquals(if (direct == null) 2 else 0, samples) }
        }
        assertNull(compare())
        assertNull(compare(direct = 2L))
    }

    @Test fun aLostEntryCanFailOverAndOnlyDefiniteRejectionNeedsPairing() = runBlocking {
        for (result in AuthCheckResult.entries) {
            val choice = ConnectionPolicy.chooseForSession(
                lan, listOf(public), { "known" }, { null },
                probe = { if (it == lan) ProbeResult.OFFLINE else ProbeResult(true, 90L, fingerprint = "known") },
                authorize = { result },
            )
            val expected = when (result) {
                AuthCheckResult.AUTHORIZED -> ConnectionPolicy.Reason.FAILOVER
                AuthCheckResult.TRANSIENT_ERROR -> null
                AuthCheckResult.REVOKED, AuthCheckResult.UNAUTHORIZED -> ConnectionPolicy.Reason.NEEDS_PAIRING
            }
            assertEquals(result.name, expected, choice?.reason)
        }
    }

    @Test fun aRejectedShortcutNeverPromptsWhileTheCurrentEntryWorks() = runBlocking {
        var attempted = false
        val choice = ConnectionPolicy.chooseForSession(
            public, listOf(lan), { "known" }, { null },
            probe = { ProbeResult(true, if (it == public) 40L else 5L, fingerprint = "known") },
            authorize = { attempted = true; AuthCheckResult.UNAUTHORIZED },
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
