package com.winlin926.dshcarry.ui

import com.winlin926.dshcarry.engine.BootStage
import com.winlin926.dshcarry.engine.SessionBootState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test

class SessionPageStateTest {
    private val loading = SessionPageState.Loading(home = true)
    private val ready = SessionBootState(BootStage.READY)

    @Test fun documentAndWorkspaceCanFinishInEitherOrder() {
        val opening = loading.progress(ready)
        val visible = SessionPageState.Visible(loaded = true, boot = ready)
        assertEquals(visible, opening.documentLoaded().reveal())
        assertEquals(visible, opening.reveal().documentLoaded())
        val failed = SessionPageState.Failed(SessionFailure(SessionErrorKind.SSL))
        assertSame(failed, failed.documentLoaded().reveal())
    }

    @Test fun onlyReadinessCanRecoverAFailedBoot() {
        val stalled = loading.progress(SessionBootState(BootStage.FAILED))
        assertEquals(SessionPageState.Delay.STALLED, stalled.delay)
        assertSame(stalled, stalled.progress(SessionBootState(BootStage.OPENING)))
        val recovered = stalled.progress(ready)
        assertEquals(SessionPageState.Delay.NORMAL, recovered.delay)
        assertSame(recovered, recovered.delayed(SessionPageState.Delay.SLOW))
    }
}
