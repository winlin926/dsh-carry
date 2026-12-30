package com.winlin926.dshcarry.notify

import com.winlin926.dshcarry.notify.NotificationPollPolicy.NextAction
import com.winlin926.dshcarry.notify.NotificationPollPolicy.PollOutcome
import org.junit.Assert.assertEquals
import org.junit.Test

class NotificationPollPolicyTest {
    @Test
    fun acceptsOldAndRevisionAwareResponsesButRejectsMissingAttention() {
        val request = NotificationHeartbeat()
        val legacy = request.parseSnapshot("""{"ok":true,"pendingAttention":{"approvals":1}}""")!!
        assertEquals(null, legacy.revision)
        assertEquals(1, legacy.snapshot.approvals)
        val latest = request.parseSnapshot("""{"ok":true,"pendingAttention":{"questions":2},"revision":17}""")!!
        assertEquals(17L, latest.revision)
        assertEquals(2, latest.snapshot.questions)
        assertEquals(null, request.parseSnapshot("""{"ok":true}"""))
    }

    @Test
    fun switchesToIdleIntervalAfterQuietBackgroundPollsAndResetsOnActivity() {
        val policy = NotificationPollPolicy(
            activeIntervalMs = 5_500L,
            idleIntervalMs = 15_000L,
            idleSnapshotThreshold = 3,
        )
        val quiet = PollOutcome.Success(pendingCount = 0, hasNewEvents = false, appVisible = false)

        assertEquals(NextAction.Schedule(5_500L), policy.decide(quiet))
        assertEquals(NextAction.Schedule(5_500L), policy.decide(quiet))
        assertEquals(NextAction.Schedule(15_000L), policy.decide(quiet))
        assertEquals(NextAction.Schedule(15_000L), policy.decide(quiet))

        // Pending approval or question immediately restores active cadence.
        val pending = PollOutcome.Success(pendingCount = 1, hasNewEvents = false, appVisible = false)
        assertEquals(NextAction.Schedule(5_500L), policy.decide(pending))
        assertEquals(NextAction.Schedule(5_500L), policy.decide(quiet))

        // Foreground visibility also keeps active cadence.
        val visible = PollOutcome.Success(pendingCount = 0, hasNewEvents = false, appVisible = true)
        assertEquals(NextAction.Schedule(5_500L), policy.decide(visible))
    }

    @Test
    fun failureBacksOffExponentiallyAndResetsOnSuccessOrNetwork() {
        val policy = NotificationPollPolicy()

        assertEquals(NextAction.Schedule(6_000L), policy.decide(PollOutcome.Failure))
        assertEquals(NextAction.Schedule(12_000L), policy.decide(PollOutcome.Failure))
        assertEquals(NextAction.Schedule(24_000L), policy.decide(PollOutcome.Failure))
        assertEquals(NextAction.Schedule(48_000L), policy.decide(PollOutcome.Failure))
        assertEquals(NextAction.Schedule(96_000L), policy.decide(PollOutcome.Failure))

        assertEquals(NextAction.Schedule(120_000L), policy.decide(PollOutcome.Failure))
        policy.onNetworkAvailable()
        assertEquals(NextAction.Schedule(6_000L), policy.decide(PollOutcome.Failure))

        val ok = PollOutcome.Success(pendingCount = 0, hasNewEvents = true, appVisible = false)
        assertEquals(NextAction.Schedule(5_500L), policy.decide(ok))
        assertEquals(NextAction.Schedule(6_000L), policy.decide(PollOutcome.Failure))
    }

    @Test
    fun temporaryProxyDenialsDoNotStopMonitoringOrPauseTheSavedHost() {
        assertEquals(false, NotificationPollPolicy.explicitlyRevoked(403, null))
        assertEquals(false, NotificationPollPolicy.explicitlyRevoked(403, "unpaired"))
        assertEquals(false, NotificationPollPolicy.explicitlyRevoked(502, "revoked"))
        assertEquals(true, NotificationPollPolicy.explicitlyRevoked(403, "revoked"))
    }

    @Test
    fun handlesRevocationAndColdStartSessionRequired() {
        val policy = NotificationPollPolicy()

        assertEquals(NextAction.StopRevoked, policy.decide(PollOutcome.Revoked))
        assertEquals(NextAction.PauseNeedsSession, policy.decide(PollOutcome.SessionRequired))
    }

    @Test
    fun revisionAwareHostsWaitOnChangesWithoutLegacyPollDelay() {
        val policy = NotificationPollPolicy()
        val ok = PollOutcome.Success(pendingCount = 0, hasNewEvents = false, appVisible = false)

        assertEquals(NextAction.Schedule(250L), policy.decide(ok.copy(supportsWait = true)))
    }
}
