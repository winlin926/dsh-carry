package com.winlin926.dshcarry.notify

import com.winlin926.dshcarry.notify.AttentionTracker.Event
import com.winlin926.dshcarry.notify.AttentionTracker.Snapshot
import com.winlin926.dshcarry.notify.AttentionTracker.TaskEndKind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AttentionTrackerTest {
    private fun snapshot(
        approvals: Int = 0,
        questions: Int = 0,
        endedAt: Long? = null,
        kind: String? = null,
    ) = Snapshot(
        approvals = approvals,
        questions = questions,
        lastTurnEndedAt = endedAt,
        lastTurnEndKind = kind,
    )

    private fun baseline(tracker: AttentionTracker, foreground: Boolean = false, first: Snapshot = snapshot()) {
        assertTrue("first frame must never emit events", tracker.onSnapshot(first, foreground).isEmpty())
        assertTrue(tracker.hasBaseline)
    }

    @Test
    fun firstSnapshotIsAlwaysSilentBaseline() {
        val tracker = AttentionTracker()
        val first = snapshot(approvals = 2, questions = 1, endedAt = 1_000L, kind = "error")

        assertTrue(tracker.onSnapshot(first, foreground = false).isEmpty())
        assertTrue(tracker.hasBaseline)
        assertEquals(3, tracker.lastPendingCount)
        assertEquals(1_000L, tracker.lastTurnEndedAt ?: Long.MIN_VALUE)
        assertEquals(TaskEndKind.ERROR, tracker.lastTurnEndKind)

        // Identical frames never replay anything.
        assertTrue(tracker.onSnapshot(first, foreground = false).isEmpty())
        assertTrue(tracker.onSnapshot(first, foreground = true).isEmpty())
    }

    @Test
    fun firstSnapshotInForegroundSetsBaselineWithoutEvents() {
        val tracker = AttentionTracker()
        val first = snapshot(approvals = 1, questions = 2, endedAt = 500L, kind = "completed")

        assertTrue(tracker.onSnapshot(first, foreground = true).isEmpty())
        assertEquals(3, tracker.lastPendingCount)
        assertEquals(500L, tracker.lastTurnEndedAt ?: Long.MIN_VALUE)
        assertTrue(tracker.onSnapshot(first, foreground = false).isEmpty())
    }

    @Test
    fun approvalIncreaseInBackgroundShowsTotal() {
        val tracker = AttentionTracker()
        baseline(tracker)

        assertEquals(listOf<Event>(Event.ShowApproval(1)), tracker.onSnapshot(snapshot(approvals = 1), false))
        assertEquals(1, tracker.lastPendingCount)
        assertEquals(listOf<Event>(Event.ShowApproval(2)), tracker.onSnapshot(snapshot(approvals = 1, questions = 1), false))
        assertEquals(listOf<Event>(Event.ShowApproval(5)), tracker.onSnapshot(snapshot(approvals = 3, questions = 2), false))
        assertEquals(5, tracker.lastPendingCount)
    }

    @Test
    fun questionIncreaseInBackgroundShowsTotal() {
        val tracker = AttentionTracker()
        baseline(tracker)

        assertEquals(listOf<Event>(Event.ShowApproval(2)), tracker.onSnapshot(snapshot(questions = 2), false))
        assertEquals(2, tracker.lastPendingCount)
    }

    @Test
    fun approvalIncreaseInForegroundIsSuppressedAndUpdatesBaseline() {
        val tracker = AttentionTracker()
        baseline(tracker, foreground = true)

        assertTrue(tracker.onSnapshot(snapshot(approvals = 1), true).isEmpty())
        assertEquals(1, tracker.lastPendingCount)
        // Going to the background with the same pending count does not replay it.
        assertTrue(tracker.onSnapshot(snapshot(approvals = 1), false).isEmpty())
        // Only a further increase while in the background alerts.
        assertEquals(listOf<Event>(Event.ShowApproval(2)), tracker.onSnapshot(snapshot(approvals = 2), false))
    }

    @Test
    fun foregroundObservedPendingIsNotReplayedAfterBackgrounding() {
        val tracker = AttentionTracker()
        baseline(tracker)

        assertTrue(tracker.onSnapshot(snapshot(approvals = 2, questions = 1), true).isEmpty())
        assertEquals(3, tracker.lastPendingCount)
        assertTrue(tracker.onSnapshot(snapshot(approvals = 2, questions = 1), false).isEmpty())
        assertEquals(listOf<Event>(Event.ShowApproval(4)), tracker.onSnapshot(snapshot(approvals = 3, questions = 1), false))
    }

    @Test
    fun partialDecreaseIsSilentAndLowersBaseline() {
        val tracker = AttentionTracker()
        baseline(tracker, first = snapshot(approvals = 3))

        assertTrue(tracker.onSnapshot(snapshot(approvals = 1), false).isEmpty())
        assertEquals(1, tracker.lastPendingCount)
        assertTrue(tracker.onSnapshot(snapshot(approvals = 1), false).isEmpty())
        assertEquals(listOf<Event>(Event.ShowApproval(2)), tracker.onSnapshot(snapshot(approvals = 2), false))
    }

    @Test
    fun pendingReachingZeroDismissesEvenInForeground() {
        val tracker = AttentionTracker()
        baseline(tracker, first = snapshot(approvals = 1, questions = 1))

        assertEquals(listOf<Event>(Event.DismissApproval), tracker.onSnapshot(snapshot(), true))
        assertEquals(0, tracker.lastPendingCount)
        assertTrue(tracker.onSnapshot(snapshot(), false).isEmpty())
        assertTrue(tracker.onSnapshot(snapshot(), true).isEmpty())
    }

    @Test
    fun dismissRearmsForNextPendingWave() {
        val tracker = AttentionTracker()
        baseline(tracker, first = snapshot(approvals = 1))

        assertEquals(listOf<Event>(Event.DismissApproval), tracker.onSnapshot(snapshot(), false))
        assertEquals(listOf<Event>(Event.ShowApproval(1)), tracker.onSnapshot(snapshot(questions = 1), false))
        assertEquals(listOf<Event>(Event.DismissApproval), tracker.onSnapshot(snapshot(), true))
    }

    @Test
    fun increaseAfterZeroBaselineShowsInBackground() {
        val tracker = AttentionTracker()
        assertTrue(tracker.onSnapshot(snapshot(), false).isEmpty())
        assertEquals(0, tracker.lastPendingCount)

        assertEquals(listOf<Event>(Event.ShowApproval(1)), tracker.onSnapshot(snapshot(approvals = 1), false))
    }

    @Test
    fun backgroundTurnEndsAreReportedOncePerTimestamp() {
        val tracker = AttentionTracker()
        baseline(tracker, first = snapshot(endedAt = 100L, kind = "completed"))

        assertEquals(
            listOf<Event>(Event.ShowTaskEnd(TaskEndKind.COMPLETED)),
            tracker.onSnapshot(snapshot(endedAt = 200L, kind = "completed"), false),
        )
        assertTrue(tracker.onSnapshot(snapshot(endedAt = 200L, kind = "completed"), false).isEmpty())
        assertEquals(200L, tracker.lastTurnEndedAt ?: Long.MIN_VALUE)
        assertEquals(
            listOf<Event>(Event.ShowTaskEnd(TaskEndKind.ERROR)),
            tracker.onSnapshot(snapshot(endedAt = 300L, kind = "error"), false),
        )
        assertEquals(
            listOf<Event>(Event.ShowTaskEnd(TaskEndKind.BLOCKED)),
            tracker.onSnapshot(snapshot(endedAt = 400L, kind = "blocked"), false),
        )
        assertEquals(TaskEndKind.BLOCKED, tracker.lastTurnEndKind)
        assertEquals(
            listOf<Event>(Event.ShowTaskEnd(TaskEndKind.COMPLETED)),
            tracker.onSnapshot(snapshot(endedAt = 500L, kind = "completed"), false),
        )
        assertEquals(TaskEndKind.COMPLETED, tracker.lastTurnEndKind)
    }

    @Test
    fun foregroundTurnEndIsSuppressedAndNotReplayedLater() {
        val tracker = AttentionTracker()
        baseline(tracker, first = snapshot(endedAt = 100L, kind = "completed"))

        assertTrue(tracker.onSnapshot(snapshot(endedAt = 200L, kind = "error"), true).isEmpty())
        assertEquals(200L, tracker.lastTurnEndedAt ?: Long.MIN_VALUE)
        assertEquals(TaskEndKind.ERROR, tracker.lastTurnEndKind)
        assertTrue(tracker.onSnapshot(snapshot(endedAt = 200L, kind = "error"), false).isEmpty())
        assertEquals(
            listOf<Event>(Event.ShowTaskEnd(TaskEndKind.BLOCKED)),
            tracker.onSnapshot(snapshot(endedAt = 300L, kind = "blocked"), false),
        )
    }

    @Test
    fun unknownMissingOrNonCanonicalKindsDegradeGracefully() {
        val tracker = AttentionTracker()
        baseline(tracker, first = snapshot(endedAt = 100L, kind = "completed"))

        assertEquals(
            listOf<Event>(Event.ShowTaskEnd(TaskEndKind.COMPLETED)),
            tracker.onSnapshot(snapshot(endedAt = 200L, kind = null), false),
        )
        assertEquals(TaskEndKind.COMPLETED, tracker.lastTurnEndKind)
        assertEquals(
            listOf<Event>(Event.ShowTaskEnd(TaskEndKind.COMPLETED)),
            tracker.onSnapshot(snapshot(endedAt = 300L, kind = "mystery"), false),
        )
        assertEquals(
            listOf<Event>(Event.ShowTaskEnd(TaskEndKind.COMPLETED)),
            tracker.onSnapshot(snapshot(endedAt = 400L, kind = "max-tokens"), false),
        )
        assertEquals(
            listOf<Event>(Event.ShowTaskEnd(TaskEndKind.ERROR)),
            tracker.onSnapshot(snapshot(endedAt = 500L, kind = " ERROR "), false),
        )
        assertEquals(TaskEndKind.ERROR, tracker.lastTurnEndKind)
        assertEquals(
            listOf<Event>(Event.ShowTaskEnd(TaskEndKind.BLOCKED)),
            tracker.onSnapshot(snapshot(endedAt = 600L, kind = "Blocked"), false),
        )
        assertEquals(TaskEndKind.BLOCKED, tracker.lastTurnEndKind)

        assertEquals(TaskEndKind.COMPLETED, TaskEndKind.fromWire(null))
        assertEquals(TaskEndKind.COMPLETED, TaskEndKind.fromWire(""))
        assertEquals(TaskEndKind.COMPLETED, TaskEndKind.fromWire("unknown"))
        assertEquals(TaskEndKind.COMPLETED, TaskEndKind.fromWire("max-tokens"))
        assertEquals(TaskEndKind.COMPLETED, TaskEndKind.fromWire("completed"))
        assertEquals(TaskEndKind.ERROR, TaskEndKind.fromWire("error"))
        assertEquals(TaskEndKind.BLOCKED, TaskEndKind.fromWire("blocked"))
    }

    @Test
    fun rollbackOrEqualTimestampsNeverReportOrLowerHighWaterMark() {
        val tracker = AttentionTracker()
        baseline(tracker, first = snapshot(endedAt = 100L, kind = "completed"))

        assertTrue(tracker.onSnapshot(snapshot(endedAt = 90L, kind = "error"), false).isEmpty())
        assertEquals(100L, tracker.lastTurnEndedAt ?: Long.MIN_VALUE)
        assertEquals(TaskEndKind.COMPLETED, tracker.lastTurnEndKind)
        assertTrue(tracker.onSnapshot(snapshot(endedAt = 100L, kind = "blocked"), false).isEmpty())
        assertEquals(TaskEndKind.COMPLETED, tracker.lastTurnEndKind)
        assertTrue(tracker.onSnapshot(snapshot(endedAt = 50L, kind = "error"), false).isEmpty())
        // The old high-water mark is retained, so replaying the same turn still does not alert.
        assertTrue(tracker.onSnapshot(snapshot(endedAt = 100L, kind = "completed"), false).isEmpty())
        assertEquals(100L, tracker.lastTurnEndedAt ?: Long.MIN_VALUE)

        assertEquals(
            listOf<Event>(Event.ShowTaskEnd(TaskEndKind.ERROR)),
            tracker.onSnapshot(snapshot(endedAt = 101L, kind = "error"), false),
        )
        assertEquals(101L, tracker.lastTurnEndedAt ?: Long.MIN_VALUE)
    }

    @Test
    fun missingTimestampAfterBaselineDoesNotReportOrReset() {
        val tracker = AttentionTracker()
        baseline(tracker, first = snapshot(endedAt = 100L))

        assertTrue(tracker.onSnapshot(snapshot(endedAt = null), false).isEmpty())
        assertEquals(100L, tracker.lastTurnEndedAt ?: Long.MIN_VALUE)
        assertTrue(tracker.onSnapshot(snapshot(endedAt = 100L), false).isEmpty())
        assertEquals(
            listOf<Event>(Event.ShowTaskEnd(TaskEndKind.COMPLETED)),
            tracker.onSnapshot(snapshot(endedAt = 101L), false),
        )
    }

    @Test
    fun turnEndAppearingAfterTimestamplessBaselineReportsInBackground() {
        val tracker = AttentionTracker()
        baseline(tracker, first = snapshot(endedAt = null))
        assertNull(tracker.lastTurnEndedAt)
        assertNull(tracker.lastTurnEndKind)

        assertEquals(
            listOf<Event>(Event.ShowTaskEnd(TaskEndKind.COMPLETED)),
            tracker.onSnapshot(snapshot(endedAt = 500L), false),
        )
        assertEquals(500L, tracker.lastTurnEndedAt ?: Long.MIN_VALUE)
    }

    @Test
    fun turnEndAppearingAfterTimestamplessForegroundBaselineIsSuppressed() {
        val tracker = AttentionTracker()
        assertTrue(tracker.onSnapshot(snapshot(endedAt = null), true).isEmpty())
        assertTrue(tracker.onSnapshot(snapshot(endedAt = 500L, kind = "error"), true).isEmpty())
        assertEquals(500L, tracker.lastTurnEndedAt ?: Long.MIN_VALUE)
        assertEquals(TaskEndKind.ERROR, tracker.lastTurnEndKind)
        assertTrue(tracker.onSnapshot(snapshot(endedAt = 500L, kind = "error"), false).isEmpty())
        assertEquals(
            listOf<Event>(Event.ShowTaskEnd(TaskEndKind.BLOCKED)),
            tracker.onSnapshot(snapshot(endedAt = 501L, kind = "blocked"), false),
        )
    }

    @Test
    fun zeroOrNegativeTimestampsAreIgnoredAsAbsent() {
        val tracker = AttentionTracker()
        assertTrue(tracker.onSnapshot(snapshot(endedAt = 0L, kind = "error"), false).isEmpty())
        assertNull(tracker.lastTurnEndedAt)
        assertNull(tracker.lastTurnEndKind)
        assertTrue(tracker.onSnapshot(snapshot(endedAt = -5L, kind = "error"), false).isEmpty())
        assertNull(tracker.lastTurnEndedAt)
        assertNull(tracker.lastTurnEndKind)

        assertEquals(
            listOf<Event>(Event.ShowTaskEnd(TaskEndKind.COMPLETED)),
            tracker.onSnapshot(snapshot(endedAt = 10L), false),
        )
    }

    @Test
    fun pendingIncreaseAndTurnEndInBackgroundEmitBothInOrder() {
        val tracker = AttentionTracker()
        baseline(tracker, first = snapshot(endedAt = 100L, kind = "completed"))

        val events = tracker.onSnapshot(snapshot(approvals = 1, questions = 1, endedAt = 200L, kind = "error"), false)
        assertEquals(listOf<Event>(Event.ShowApproval(2), Event.ShowTaskEnd(TaskEndKind.ERROR)), events)
        assertTrue(tracker.onSnapshot(snapshot(approvals = 1, questions = 1, endedAt = 200L, kind = "error"), false).isEmpty())
    }

    @Test
    fun pendingDismissAndTurnEndInForegroundOnlyDismisses() {
        val tracker = AttentionTracker()
        baseline(tracker, first = snapshot(approvals = 2, endedAt = 100L, kind = "completed"))

        val events = tracker.onSnapshot(snapshot(endedAt = 200L, kind = "blocked"), true)
        assertEquals(listOf<Event>(Event.DismissApproval), events)
        assertEquals(200L, tracker.lastTurnEndedAt ?: Long.MIN_VALUE)
        assertEquals(TaskEndKind.BLOCKED, tracker.lastTurnEndKind)
        assertTrue(tracker.onSnapshot(snapshot(endedAt = 200L, kind = "blocked"), false).isEmpty())
    }

    @Test
    fun foregroundSuppressesShowsButUpdatesEveryBaseline() {
        val tracker = AttentionTracker()
        baseline(tracker, first = snapshot(approvals = 1, endedAt = 100L, kind = "completed"))

        assertTrue(tracker.onSnapshot(snapshot(approvals = 3, questions = 1, endedAt = 200L, kind = "error"), true).isEmpty())
        assertEquals(4, tracker.lastPendingCount)
        assertEquals(200L, tracker.lastTurnEndedAt ?: Long.MIN_VALUE)
        assertEquals(TaskEndKind.ERROR, tracker.lastTurnEndKind)
        assertTrue(tracker.onSnapshot(snapshot(approvals = 3, questions = 1, endedAt = 200L, kind = "error"), false).isEmpty())

        val events = tracker.onSnapshot(snapshot(approvals = 4, questions = 1, endedAt = 201L, kind = "blocked"), false)
        assertEquals(listOf<Event>(Event.ShowApproval(5), Event.ShowTaskEnd(TaskEndKind.BLOCKED)), events)
    }

    @Test
    fun negativeCountsAreClamped() {
        assertEquals(0, snapshot(approvals = -3, questions = -2).pendingCount)
        assertEquals(2, snapshot(approvals = -3, questions = 2).pendingCount)
        assertEquals(Int.MAX_VALUE, snapshot(approvals = Int.MAX_VALUE, questions = 1).pendingCount)

        val tracker = AttentionTracker()
        assertTrue(tracker.onSnapshot(snapshot(approvals = -5, questions = -5), false).isEmpty())
        assertEquals(0, tracker.lastPendingCount)
        assertEquals(listOf<Event>(Event.ShowApproval(1)), tracker.onSnapshot(snapshot(approvals = -1, questions = 1), false))
    }

    @Test
    fun resetForgetsBaselineAndHighWaterMark() {
        val tracker = AttentionTracker()
        baseline(tracker, first = snapshot(approvals = 1, endedAt = 100L, kind = "completed"))
        assertEquals(listOf<Event>(Event.ShowApproval(2)), tracker.onSnapshot(snapshot(approvals = 2), false))
        assertEquals(
            listOf<Event>(Event.ShowTaskEnd(TaskEndKind.COMPLETED)),
            tracker.onSnapshot(snapshot(approvals = 2, endedAt = 200L), false),
        )

        tracker.reset()
        assertFalse(tracker.hasBaseline)
        assertEquals(0, tracker.lastPendingCount)
        assertNull(tracker.lastTurnEndedAt)
        assertNull(tracker.lastTurnEndKind)

        // The next snapshot is a fresh silent baseline, even though its values are higher than before.
        assertTrue(tracker.onSnapshot(snapshot(approvals = 5, endedAt = 300L, kind = "error"), false).isEmpty())
        assertEquals(5, tracker.lastPendingCount)
        assertEquals(300L, tracker.lastTurnEndedAt ?: Long.MIN_VALUE)
        assertEquals(TaskEndKind.ERROR, tracker.lastTurnEndKind)
        assertEquals(
            listOf<Event>(Event.ShowApproval(6), Event.ShowTaskEnd(TaskEndKind.BLOCKED)),
            tracker.onSnapshot(snapshot(approvals = 6, endedAt = 301L, kind = "blocked"), false),
        )
    }

    @Test
    fun snapshotDefaultsAreEmptyAndNonPending() {
        val empty = Snapshot()
        assertEquals(0, empty.pendingCount)
        assertNull(empty.lastTurnEndedAt)
        assertNull(empty.lastTurnEndKind)

        val tracker = AttentionTracker()
        assertFalse(tracker.hasBaseline)
        assertEquals(0, tracker.lastPendingCount)
        assertNull(tracker.lastTurnEndedAt)
        assertNull(tracker.lastTurnEndKind)
    }
}
