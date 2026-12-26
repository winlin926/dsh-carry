package com.winlin926.dshcarry.ui

import com.winlin926.dshcarry.engine.BootStage
import com.winlin926.dshcarry.engine.SessionBootState

/** Gecko can finish loading before or after the workspace reports readiness. */
internal sealed interface SessionPageState {
    val loaded: Boolean get() = false
    val boot: SessionBootState? get() = null

    enum class Delay { NORMAL, SLOW, STALLED }

    data class Loading(
        val home: Boolean,
        override val loaded: Boolean = false,
        override val boot: SessionBootState? = null,
        val delay: Delay = Delay.NORMAL,
    ) : SessionPageState {
        fun progress(next: SessionBootState): Loading {
            if (!home || (boot?.stage == BootStage.FAILED && next.stage != BootStage.READY)) return this
            return copy(boot = next, delay = if (next.stage == BootStage.FAILED) Delay.STALLED else Delay.NORMAL)
        }

        fun delayed(next: Delay): Loading {
            if (!home || delay == Delay.STALLED || boot?.stage == BootStage.READY) return this
            return copy(delay = next)
        }
    }

    data class Visible(override val loaded: Boolean, override val boot: SessionBootState?) : SessionPageState
    data class Failed(val failure: SessionFailure) : SessionPageState
    data object Idle : SessionPageState

    fun documentLoaded(): SessionPageState = when (this) {
        is Loading -> copy(loaded = true)
        is Visible -> copy(loaded = true)
        is Failed, Idle -> this
    }

    fun reveal(): SessionPageState = if (this is Loading) Visible(loaded, boot) else this
}
