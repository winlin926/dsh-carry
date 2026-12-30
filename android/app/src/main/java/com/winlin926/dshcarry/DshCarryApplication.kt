package com.winlin926.dshcarry

import android.app.Application
import android.content.res.Configuration
import com.winlin926.dshcarry.engine.ParkedSession
import com.winlin926.dshcarry.data.AppThemeState
import com.winlin926.dshcarry.engine.GeckoRuntimeHolder
import com.winlin926.dshcarry.engine.LaunchTiming
import com.winlin926.dshcarry.ui.syncGeckoAccent
import com.winlin926.dshcarry.update.AppUpdateManager
import com.winlin926.dshcarry.util.MainProcessGuard

class DshCarryApplication : Application() {
    override fun onConfigurationChanged(newConfig: Configuration) {
        syncGeckoAccent()
        super.onConfigurationChanged(newConfig)
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (ParkedSession.shouldClearOnTrimMemory(level)) ParkedSession.clear()
    }

    override fun onCreate() {
        super.onCreate()
        // GeckoView helper processes (:crashhelper, :gpu, :tab) also run Application.onCreate().
        // Never initialize or pre-warm Gecko there; an unknown process name conservatively skips.
        if (!MainProcessGuard.isCurrentProcessMain(this)) return
        AppThemeState.init(this)
        syncGeckoAccent()
        LaunchTiming.start(this)
        GeckoRuntimeHolder.initContext(this)
        AppUpdateManager.init(this)
    }
}
