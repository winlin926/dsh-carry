package com.winlin926.dshcarry.engine

import java.util.Locale

/** Boot stages shared with the web boot script (`reportBootState` payload). */
enum class BootStage(val wireName: String) {
    CONNECTING("connecting"),
    DOWNLOADING("downloading"),
    UPDATING("updating"),
    OPENING("opening"),
    READY("ready"),
    FAILED("failed"),
    ;

    companion object {
        fun fromWire(raw: String?): BootStage? {
            val normalized = raw?.trim()?.lowercase(Locale.ROOT) ?: return null
            return entries.firstOrNull { it.wireName == normalized }
        }
    }
}

/** Validated boot state: [progress] is clamped to 0..1 when present, [label] is human copy. */
data class SessionBootState(
    val stage: BootStage,
    val progress: Float? = null,
    val label: String? = null,
    val done: Int? = null,
    val total: Int? = null,
)

/** Only the bundled extension can confirm the foreground conversation. */
sealed interface WebBackResult {
    data object Handled : WebBackResult
    data object Unknown : WebBackResult
    data object History : WebBackResult
    data class Home(val document: Long, val generation: Int) : WebBackResult
}
