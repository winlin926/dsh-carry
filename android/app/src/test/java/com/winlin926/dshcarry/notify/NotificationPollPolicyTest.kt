package com.winlin926.dshcarry.notify

import com.winlin926.dshcarry.notify.NotificationPollPolicy.NextAction
import com.winlin926.dshcarry.notify.NotificationPollPolicy.PollOutcome
import org.junit.Assert.assertEquals
import org.junit.Test

class NotificationPollPolicyTest {
    @Test
    fun switchesToIdleIntervalAfterQuietBackgroundPollsAndResetsOnActivity() {
        val policy = NotificationPollPolicy(
            activeIntervalMs = 5_500L,
            idleIntervalMs = 15_000L,
            idleSnapshotThreshold = 3,
        )
        val quiet = PollOutcome.Success(pendingCount = 0, hasNewEvents = false, appVisible = false)

        assertEquals(NextAction.Schedule(5_500L), policy.decide(quiet, pollNowRequested = false))
        assertEquals(NextAction.Schedule(5_500L), policy.decide(quiet, pollNowRequested = false))
        assertEquals(NextAction.Schedule(15_000L), policy.decide(quiet, pollNowRequested = false))
        assertEquals(NextAction.Schedule(15_000L), policy.decide(quiet, pollNowRequested = false))

        // Pending approval or question immediately restores active cadence.
        val pending = PollOutcome.Success(pendingCount = 1, hasNewEvents = false, appVisible = false)
        assertEquals(NextAction.Schedule(5_500L), policy.decide(pending, pollNowRequested = false))
        assertEquals(NextAction.Schedule(5_500L), policy.decide(quiet, pollNowRequested = false))

        // Foreground visibility also keeps active cadence.
        val visible = PollOutcome.Success(pendingCount = 0, hasNewEvents = false, appVisible = true)
        assertEquals(NextAction.Schedule(5_500L), policy.decide(visible, pollNowRequested = false))
    }

    @Test
    fun failureBacksOffExponentiallyAndResetsOnSuccessOrNetwork() {
        val policy = NotificationPollPolicy()

        assertEquals(NextAction.Schedule(6_000L), policy.decide(PollOutcome.Failure, pollNowRequested = false))
        // Immediate retry request does not burn a backoff step.
        assertEquals(NextAction.Schedule(0L), policy.decide(PollOutcome.Failure, pollNowRequested = true))
        assertEquals(NextAction.Schedule(12_000L), policy.decide(PollOutcome.Failure, pollNowRequested = false))
        assertEquals(NextAction.Schedule(24_000L), policy.decide(PollOutcome.Failure, pollNowRequested = false))
        assertEquals(NextAction.Schedule(30_000L), policy.decide(PollOutcome.Failure, pollNowRequested = false))
        assertEquals(NextAction.Schedule(30_000L), policy.decide(PollOutcome.Failure, pollNowRequested = false))

        policy.onNetworkAvailable()
        assertEquals(NextAction.Schedule(6_000L), policy.decide(PollOutcome.Failure, pollNowRequested = false))

        val ok = PollOutcome.Success(pendingCount = 0, hasNewEvents = true, appVisible = false)
        assertEquals(NextAction.Schedule(5_500L), policy.decide(ok, pollNowRequested = false))
        assertEquals(NextAction.Schedule(6_000L), policy.decide(PollOutcome.Failure, pollNowRequested = false))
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

        assertEquals(NextAction.StopRevoked, policy.decide(PollOutcome.Revoked, pollNowRequested = false))
        assertEquals(NextAction.PauseNeedsSession, policy.decide(PollOutcome.SessionRequired, pollNowRequested = false))
    }

    @Test
    fun pollNowRequestedOverridesNormalInterval() {
        val policy = NotificationPollPolicy()
        val ok = PollOutcome.Success(pendingCount = 0, hasNewEvents = false, appVisible = false)

        assertEquals(NextAction.Schedule(0L), policy.decide(ok, pollNowRequested = true))
    }
}
