package com.winlin926.dshcarry.ui

import androidx.annotation.StringRes
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.engine.BootStage
import com.winlin926.dshcarry.engine.SessionBootState

internal enum class SessionFailure(
    @param:StringRes val title: Int,
    @param:StringRes val retry: Int? = null,
    @param:StringRes val detail: Int? = null,
) {
    OFFLINE(R.string.session_error_offline_title, R.string.action_retry),
    ROUTE(R.string.session_route_unavailable, R.string.action_retry),
    UNAVAILABLE(R.string.session_no_response, R.string.action_retry, R.string.session_check_computer),
    SSL(R.string.session_error_ssl_title, R.string.action_retry),
    ENGINE(R.string.session_engine_error, R.string.session_action_reload),
    PAIRING(R.string.session_error_pairing_title, detail = R.string.session_scan_again),
    UNPAIRED(R.string.session_pair_again, detail = R.string.session_scan_same_computer),
    REVOKED(R.string.session_revoked, detail = R.string.session_scan_same_computer),
    LAN_DENIED(R.string.session_lan_denied, detail = R.string.session_scan_same_computer),
    INVALID_ADDRESS(R.string.session_error_invalid_origin),
    MISSING_ADDRESS(R.string.session_error_missing_address),
    STORAGE(R.string.session_error_unable_to_open, detail = R.string.hostlist_error_read_failed),
}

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
