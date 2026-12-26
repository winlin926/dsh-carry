package com.winlin926.dshcarry.engine

internal object EngineSchemes {
    val SAFE_EXTERNAL_SCHEMES = setOf("tel", "mailto", "sms", "geo")

    fun isAllowedBlobUrl(url: String, expectedOrigin: String, sameOrigin: (String, String) -> Boolean): Boolean {
        if (!url.startsWith("blob:", ignoreCase = true)) return false
        val inner = url.substring("blob:".length)
        return sameOrigin(inner, expectedOrigin)
    }
}
