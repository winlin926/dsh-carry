package com.winlin926.dshcarry.notify

/**
 * Pure polling-interval and backoff state machine for [NotificationMonitorService].
 * Kept free of Android framework dependencies so it can be verified directly on the JVM.
 */
internal class NotificationPollPolicy(
    private val activeIntervalMs: Long = ACTIVE_POLL_INTERVAL_MS,
    private val idleIntervalMs: Long = IDLE_POLL_INTERVAL_MS,
    private val idleSnapshotThreshold: Int = IDLE_SNAPSHOT_THRESHOLD,
    private val initialBackoffMs: Long = INITIAL_BACKOFF_MS,
    private val maxBackoffMs: Long = MAX_BACKOFF_MS,
) {
    private var nextFailureDelayMs: Long = initialBackoffMs
    private var consecutiveQuietBackgroundPolls: Int = 0

    sealed interface PollOutcome {
        data class Success(
            val pendingCount: Int,
            val hasNewEvents: Boolean,
            val appVisible: Boolean,
        ) : PollOutcome

        data object Failure : PollOutcome
        data object Revoked : PollOutcome
        data object SessionRequired : PollOutcome
    }

    sealed interface NextAction {
        data class Schedule(val delayMs: Long) : NextAction
        data object StopRevoked : NextAction
        data object PauseNeedsSession : NextAction
    }

    fun reset() {
        nextFailureDelayMs = initialBackoffMs
        consecutiveQuietBackgroundPolls = 0
    }

    fun onNetworkAvailable() {
        nextFailureDelayMs = initialBackoffMs
    }

    fun onVisibilityChanged(visible: Boolean) {
        if (visible) {
            consecutiveQuietBackgroundPolls = 0
        }
    }

    fun decide(outcome: PollOutcome, pollNowRequested: Boolean): NextAction {
        return when (outcome) {
            PollOutcome.Revoked -> NextAction.StopRevoked
            PollOutcome.SessionRequired -> NextAction.PauseNeedsSession
            is PollOutcome.Success -> {
                nextFailureDelayMs = initialBackoffMs
                val isQuietBackground = !outcome.appVisible && outcome.pendingCount <= 0 && !outcome.hasNewEvents
                if (isQuietBackground) {
                    consecutiveQuietBackgroundPolls++
                } else {
                    consecutiveQuietBackgroundPolls = 0
                }
                val delay = when {
                    pollNowRequested -> 0L
                    consecutiveQuietBackgroundPolls >= idleSnapshotThreshold -> idleIntervalMs
                    else -> activeIntervalMs
                }
                NextAction.Schedule(delay)
            }
            PollOutcome.Failure -> {
                consecutiveQuietBackgroundPolls = 0
                val delay = if (pollNowRequested) {
                    0L
                } else {
                    val current = nextFailureDelayMs
                    nextFailureDelayMs = minOf(nextFailureDelayMs * 2, maxBackoffMs)
                    current
                }
                NextAction.Schedule(delay)
            }
        }
    }

    companion object {
        fun explicitlyRevoked(code: Int, signal: String?): Boolean = code == 403 && signal == "revoked"

        const val ACTIVE_POLL_INTERVAL_MS = 5_500L
        const val IDLE_POLL_INTERVAL_MS = 15_000L
        const val IDLE_SNAPSHOT_THRESHOLD = 10
        const val INITIAL_BACKOFF_MS = 6_000L
        const val MAX_BACKOFF_MS = 30_000L
    }
}
