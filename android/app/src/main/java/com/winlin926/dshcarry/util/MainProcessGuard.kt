package com.winlin926.dshcarry.util

import android.annotation.TargetApi
import android.app.ActivityManager
import android.app.Application
import android.content.Context
import android.os.Build
import android.os.Process

/**
 * GeckoRuntime may only live in the main application process. Android starts [Application] in
 * GeckoView's isolated helper processes too, where creating a runtime causes massive duplicate
 * memory use and gets the app killed by the system.
 */
internal object MainProcessGuard {
    fun isMainProcess(processName: String?, packageName: String?): Boolean =
        !processName.isNullOrBlank() && !packageName.isNullOrBlank() && processName == packageName

    /** Pure resolution pipeline so API 28+ and legacy fallbacks can be tested on the JVM. */
    fun resolveProcessName(
        sdkInt: Int,
        currentPid: Int,
        api28ProcessName: () -> String?,
        runningProcesses: () -> List<Pair<Int, String?>>?,
    ): String? = try {
        val name = if (sdkInt >= Build.VERSION_CODES.P) {
            api28ProcessName()
        } else {
            runningProcesses()?.firstOrNull { it.first == currentPid }?.second
        }
        name?.takeIf { it.isNotBlank() }
    } catch (_: Throwable) {
        null
    }

    fun resolveProcessName(context: Context): String? {
        val app = context.applicationContext ?: context
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            api28ProcessName()?.takeIf { it.isNotBlank() }
        } else {
            resolveProcessName(
                sdkInt = Build.VERSION.SDK_INT,
                currentPid = Process.myPid(),
                api28ProcessName = { null },
                runningProcesses = {
                    val manager = app.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
                    manager?.runningAppProcesses?.map { it.pid to it.processName }
                },
            )
        }
    }

    @TargetApi(Build.VERSION_CODES.P)
    private fun api28ProcessName(): String? = try {
        Application.getProcessName()
    } catch (_: Throwable) {
        null
    }

    fun isCurrentProcessMain(context: Context): Boolean {
        val app = context.applicationContext ?: context
        return isMainProcess(resolveProcessName(context), app.packageName)
    }

    fun requireMainProcess(processName: String?, packageName: String?) {
        check(isMainProcess(processName, packageName)) {
            "Refusing to initialize GeckoRuntime outside the main app process " +
                "(package=$packageName, process=$processName)"
        }
    }

    fun requireMainProcess(context: Context) {
        val app = context.applicationContext ?: context
        requireMainProcess(resolveProcessName(context), app.packageName)
    }
}
