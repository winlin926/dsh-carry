package com.winlin926.dshcarry.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RouteSwitchConfirmationTest {
    private val lan = "http://192.168.1.10:43128"
    private val pub = "https://pc.example.com"
    private val snapshot = PageStateSnapshot(
        recognized = true,
        path = "/chat/s1",
        sessionId = "s1",
        draftText = "half-written draft",
        draftRestorable = true,
        scrollTop = 120,
        atBottom = false,
    )

    private fun pending(id: String = "restore-1", from: String = lan, to: String = pub) =
        RouteSwitchConfirmation.Pending(id, from, "$from/chat/s1", to, snapshot)

    private fun ids(): () -> String {
        var next = 10
        return { "restore-${next++}" }
    }

    @Test
    fun switchIsConfirmedOnlyBySuccessfulRestoreOnTheTargetWorkspace() {
        val confirmation = RouteSwitchConfirmation()
        confirmation.begin(pending())
        val stale = confirmation.onRestoreResult(
            PageStateRestoreResult(id = "restore-other", ok = true),
            canGoBack = true, activeOrigin = pub, nextId = ids(),
        )
        assertEquals(RouteSwitchConfirmation.Outcome.None, stale)
        assertNotNull(confirmation.pending)

        val wrongOrigin = confirmation.onRestoreResult(
            PageStateRestoreResult(id = "restore-1", ok = true, draftRestored = true, scrollRestored = true),
            canGoBack = true, activeOrigin = lan, nextId = ids(),
        )
        assertEquals(RouteSwitchConfirmation.Outcome.None, wrongOrigin)
        assertNotNull(confirmation.pending)
        val confirmed = confirmation.onRestoreResult(
            PageStateRestoreResult(id = "restore-1", ok = true, draftRestored = true, scrollRestored = true),
            canGoBack = true, activeOrigin = pub, nextId = ids(),
        )
        assertTrue(confirmed is RouteSwitchConfirmation.Outcome.Confirmed)
        assertNull(confirmation.pending)
        assertNull(confirmation.rollbackId)
        assertNull(confirmation.restoreFor(pub))
    }

    @Test
    fun failedRestoreRollsBackToTheOriginalPageAndReArmsTheSnapshot() {
        val confirmation = RouteSwitchConfirmation()
        confirmation.begin(pending())
        val outcome = confirmation.onRestoreResult(
            PageStateRestoreResult(id = "restore-1", ok = false, draftRestored = false, scrollRestored = true),
            canGoBack = true, activeOrigin = pub, nextId = ids(),
        )
        val rollback = outcome as RouteSwitchConfirmation.Outcome.RollBack
        assertEquals(lan, rollback.pending.fromOrigin)
        assertEquals(snapshot, rollback.pending.snapshot)
        assertNotNull(confirmation.rollbackId)
        assertEquals(rollback.rollbackId, confirmation.rollbackId)
        assertEquals(PendingPageStateRestore(rollback.rollbackId, snapshot), confirmation.restoreFor(lan))
        assertNull(confirmation.pending)

        val restored = confirmation.onRestoreResult(
            PageStateRestoreResult(id = rollback.rollbackId, ok = true),
            canGoBack = true, activeOrigin = lan, nextId = ids(),
        )
        assertTrue(restored is RouteSwitchConfirmation.Outcome.OriginalRestored)
        assertEquals(true, (restored as RouteSwitchConfirmation.Outcome.OriginalRestored).restored)
        assertNull(confirmation.rollbackId)
    }

    @Test
    fun errorPageOrUnconfirmedRestoreNeverConsumesTheSnapshot() {
        for (result in listOf(
            PageStateRestoreResult(id = "restore-1", ok = false, workspace = false),
            PageStateRestoreResult(id = "restore-1", ok = true, workspace = false),
            PageStateRestoreResult(id = "restore-1", ok = false, timedOut = true),
        )) {
            val confirmation = RouteSwitchConfirmation()
            confirmation.begin(pending())
            val outcome = confirmation.onRestoreResult(
                result, canGoBack = true, activeOrigin = pub, nextId = ids(),
            )
            val rollback = outcome as RouteSwitchConfirmation.Outcome.RollBack
            assertEquals(snapshot, rollback.pending.snapshot)
            val original = confirmation.onRestoreResult(
                PageStateRestoreResult(id = rollback.rollbackId, ok = false, draftRestored = false),
                canGoBack = true, activeOrigin = lan, nextId = ids(),
            )
            assertTrue(original is RouteSwitchConfirmation.Outcome.OriginalRestored)
            assertEquals(false, (original as RouteSwitchConfirmation.Outcome.OriginalRestored).restored)
        }
    }

    @Test
    fun withoutHistoryTheCurrentPageIsKeptAndTheSnapshotStaysArmed() {
        val confirmation = RouteSwitchConfirmation()
        confirmation.begin(pending(id = "restore-2", from = pub, to = lan))
        val outcome = confirmation.onRestoreResult(
            PageStateRestoreResult(id = "restore-2", ok = false),
            canGoBack = false, activeOrigin = lan, nextId = ids(),
        )
        val stay = outcome as RouteSwitchConfirmation.Outcome.Stay
        assertEquals(snapshot, stay.pending.snapshot)
        assertNotNull(confirmation.rollbackId)
        val retried = confirmation.onRestoreResult(
            PageStateRestoreResult(id = stay.retryId, ok = true),
            canGoBack = false, activeOrigin = lan, nextId = ids(),
        )
        assertTrue(retried is RouteSwitchConfirmation.Outcome.OriginalRestored)
        assertEquals(true, (retried as RouteSwitchConfirmation.Outcome.OriginalRestored).restored)
    }

    @Test
    fun interruptedSwitchRollsBackAndIgnoresLateResultsForTheFailedTarget() {
        val confirmation = RouteSwitchConfirmation()
        confirmation.begin(pending())
        val outcome = confirmation.onInterrupted(
            activeOrigin = pub, canGoBack = true, nextId = ids(),
        )
        val rollback = outcome as RouteSwitchConfirmation.Outcome.RollBack
        val late = confirmation.onRestoreResult(
            PageStateRestoreResult(id = "restore-1", ok = true),
            canGoBack = true, activeOrigin = lan, nextId = ids(),
        )
        assertEquals(RouteSwitchConfirmation.Outcome.None, late)
        val original = confirmation.onRestoreResult(
            PageStateRestoreResult(id = rollback.rollbackId, ok = true),
            canGoBack = true, activeOrigin = lan, nextId = ids(),
        )
        assertTrue(original is RouteSwitchConfirmation.Outcome.OriginalRestored)
    }

    @Test
    fun retryAbandonsConfirmationButKeepsTheSnapshotArmedForTheNextDocument() {
        val confirmation = RouteSwitchConfirmation()
        confirmation.begin(pending())
        val armed = confirmation.abandonForRetry(ids())
        assertNotNull(armed)
        assertNull(confirmation.pending)
        assertEquals(armed, confirmation.rollbackId)
        val outcome = confirmation.onRestoreResult(
            PageStateRestoreResult(id = armed!!, ok = true),
            canGoBack = false, activeOrigin = lan, nextId = ids(),
        )
        assertTrue(outcome is RouteSwitchConfirmation.Outcome.OriginalRestored)
    }
}
