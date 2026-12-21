package com.winlin926.dshcarry.engine

/** In-memory + StorageController cookie adapter for the `gecko` flavor. */
internal object GeckoCookieStore : EngineCookieStore {
    override fun getCookieHeader(urlOrOrigin: String): String? = GeckoRuntimeHolder.getCookieHeader(urlOrOrigin)

    override fun getCookieHeaderIfReady(urlOrOrigin: String): String? =
        GeckoRuntimeHolder.getCookieHeader(urlOrOrigin, allowRuntimeBoot = false)

    override fun isRuntimeReady(): Boolean = GeckoRuntimeHolder.isRuntimeInitialized()

    override fun clearForOrigin(origin: String) {
        GeckoRuntimeHolder.clearDataForOrigin(origin)
    }

    override fun flush() {
        // GeckoView persists cookies internally without an explicit synchronous flush API.
    }
}
