package com.winlin926.dshcarry.notify

import java.util.Locale

/**
 * Pure-JVM state machine for the zero-GMS background alert monitor.
 *
 * It compares consecutive `pushHeartbeat` snapshots and reports only newly appeared attention:
 *  - the first snapshot is always a silent baseline;
 *  - pending approvals/questions only notify on an increase while the app is in the background;
 *  - pending dropping to zero always emits [Event.DismissApproval], even in the foreground;
 *  - a strictly newer `lastTurnEndedAt` emits one task-end event, only while in the background.
 *
 * Foreground snapshots still advance the baselines, so returning to the background never replays
 * attention that was already seen on screen. No Android types are referenced here on purpose.
 */
class AttentionTracker {
    data class Snapshot(
        val approvals: Int = 0,
        val questions: Int = 0,
        val lastTurnEndedAt: Long? = null,
        val lastTurnEndKind: String? = null,
    ) {
        /** Combined pending approvals + questions, clamped to a non-negative count. */
        val pendingCount: Int
            get() {
                val total = approvals.coerceAtLeast(0).toLong() + questions.coerceAtLeast(0).toLong()
                return total.coerceAtMost(Int.MAX_VALUE.toLong()).toInt()
            }
    }

    enum class TaskEndKind(val wire: String) {
        COMPLETED("completed"),
        ERROR("error"),
        BLOCKED("blocked"),
        ;

        companion object {
            /**
             * Maps the server's turn end kind. `max-tokens` and any missing/unknown value degrade to
             * [COMPLETED]; the server already reports non-failed ends as `completed`.
             */
            fun fromWire(raw: String?): TaskEndKind = when (raw?.trim()?.lowercase(Locale.ROOT)) {
                "error" -> ERROR
                "blocked" -> BLOCKED
                else -> COMPLETED
            }
        }
    }

    sealed interface Event {
        /** Pending approvals/questions grew to [count] while in the background. */
        data class ShowApproval(val count: Int) : Event

        /** Pending attention reached zero; clear any approval notification even in the foreground. */
        data object DismissApproval : Event

        /** A new turn finished while in the background. */
        data class ShowTaskEnd(val kind: TaskEndKind) : Event
    }

    /** Last observed pending total (approvals + questions). */
    var lastPendingCount: Int = 0
        private set

    /** High-water mark of `lastTurnEndedAt`; null until a valid positive timestamp is observed. */
    var lastTurnEndedAt: Long? = null
        private set

    /** Normalized kind that belongs to [lastTurnEndedAt]. */
    var lastTurnEndKind: TaskEndKind? = null
        private set

    /** True once the first snapshot has been consumed as the silent baseline. */
    var hasBaseline: Boolean = false
        private set

    @Synchronized
    fun onSnapshot(snapshot: Snapshot, foreground: Boolean): List<Event> {
        val count = snapshot.pendingCount
        val endedAt = snapshot.lastTurnEndedAt?.takeIf { it > 0L }

        if (!hasBaseline) {
            hasBaseline = true
            lastPendingCount = count
            if (endedAt != null) {
                lastTurnEndedAt = endedAt
                lastTurnEndKind = TaskEndKind.fromWire(snapshot.lastTurnEndKind)
            }
            return emptyList()
        }

        val events = ArrayList<Event>(2)

        val previousCount = lastPendingCount
        if (count > previousCount) {
            if (!foreground) events.add(Event.ShowApproval(count))
            lastPendingCount = count
        } else if (count == 0 && previousCount > 0) {
            events.add(Event.DismissApproval)
            lastPendingCount = 0
        } else if (count != previousCount) {
            // Partial decrease: advance the baseline silently so a later rise is measured from here.
            lastPendingCount = count
        }

        if (endedAt != null) {
            val previousEnd = lastTurnEndedAt
            if (previousEnd == null || endedAt > previousEnd) {
                val kind = TaskEndKind.fromWire(snapshot.lastTurnEndKind)
                if (!foreground) events.add(Event.ShowTaskEnd(kind))
                lastTurnEndedAt = endedAt
                lastTurnEndKind = kind
            }
            // Equal or smaller timestamps are the same/stale turn: never report and never lower the mark.
        }

        return events
    }

    /** Forgets every baseline; the next snapshot is treated as a first frame again. */
    @Synchronized
    fun reset() {
        hasBaseline = false
        lastPendingCount = 0
        lastTurnEndedAt = null
        lastTurnEndKind = null
    }
}
