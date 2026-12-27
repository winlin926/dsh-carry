package com.winlin926.dshcarry

import android.app.Application
import android.content.ComponentCallbacks2
import com.winlin926.dshcarry.engine.ParkedSession
import com.winlin926.dshcarry.data.AppThemeState
import com.winlin926.dshcarry.engine.GeckoRuntimeHolder
import com.winlin926.dshcarry.engine.LaunchTiming
import com.winlin926.dshcarry.update.AppUpdateManager
import com.winlin926.dshcarry.util.MainProcessGuard

class DshCarryApplication : Application() {
    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (level >= ComponentCallbacks2.TRIM_MEMORY_BACKGROUND || level in 10..19) ParkedSession.clear()
    }

    override fun onCreate() {
        super.onCreate()
        // GeckoView helper processes (:crashhelper, :gpu, :tab) also run Application.onCreate().
        // Never initialize or pre-warm Gecko there; an unknown process name conservatively skips.
        if (!MainProcessGuard.isCurrentProcessMain(this)) return
        AppThemeState.init(this)
        LaunchTiming.start(this)
        GeckoRuntimeHolder.initContext(this)
        AppUpdateManager.init(this)
    }
}
