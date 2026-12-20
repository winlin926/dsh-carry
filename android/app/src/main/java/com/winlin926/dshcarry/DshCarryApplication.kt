package com.winlin926.dshcarry

import android.app.Application
import com.winlin926.dshcarry.engine.GeckoRuntimeHolder
import com.winlin926.dshcarry.engine.LaunchTiming
import com.winlin926.dshcarry.util.MainProcessGuard

/**
 * Initializes process-wide context only. GeckoRuntime warm-up is driven by the session launch
 * screen after its first frame so a cold start never blocks on an unpredictable idle slot.
 */
class DshCarryApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        // GeckoView helper processes (:crashhelper, :gpu, :tab) also run Application.onCreate().
        // Never initialize or pre-warm Gecko there; an unknown process name conservatively skips.
        if (!MainProcessGuard.isCurrentProcessMain(this)) return
        LaunchTiming.start(this)
        GeckoRuntimeHolder.initContext(this)
    }
}
