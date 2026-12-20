package com.winlin926.dshcarry

import android.app.Application
import android.os.Looper
import android.util.Log
import com.winlin926.dshcarry.engine.GeckoRuntimeHolder
import com.winlin926.dshcarry.engine.LaunchTiming
import com.winlin926.dshcarry.util.MainProcessGuard

/**
 * Warms the process-wide GeckoRuntime on the first main-thread idle slot so the first session
 * opens faster without delaying the host list's first frame.
 */
class DshCarryApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        // GeckoView helper processes (:crashhelper, :gpu, :tab) also run Application.onCreate().
        // Never initialize or pre-warm Gecko there; an unknown process name conservatively skips.
        if (!MainProcessGuard.isCurrentProcessMain(this)) return
        LaunchTiming.start(this)
        GeckoRuntimeHolder.initContext(this)
        Looper.myQueue().addIdleHandler {
            if (MainProcessGuard.isCurrentProcessMain(this)) {
                runCatching { GeckoRuntimeHolder.getOrCreate(this) }
                    .onFailure { Log.w(TAG, "Gecko runtime warm-up skipped", it) }
            }
            false
        }
    }

    private companion object {
        const val TAG = "DshCarryApp"
    }
}
