package com.winlin926.dshcarry.engine

/** Persist only known metrics and enum values. URLs, origins and free text never enter the timeline. */
internal object TimingFields {
    private val metrics = setOf(
        "elapsedMs", "latencyMs", "authorizationMs", "pageMs", "connectionMs", "directLatencyMs",
        "upstreamLatencyMs", "ms", "progress", "done", "total", "prefetched", "retry", "ok",
        "hostListBelow", "clearTask", "success", "skipped", "ready", "direct", "check", "vpn",
        "candidates", "lossless", "lanReachable",
    )
    private val labels = setOf("target", "type", "network", "physical", "entry", "line", "route", "outcome", "remembered", "reason")
    private val values = setOf(
        "session", "host_list", "wifi", "ethernet", "vpn", "cellular", "none", "unknown", "lan", "public",
        "upstream", "direct", "relay", "selfhost", "ONLINE", "OFFLINE", "UNKNOWN", "active_timeout",
        "legacy_timeout", "no_progress", "authorization_failed", "official-startup-failure",
    )
    private val webEvents = setOf(
        "boot_start", "graph_ready", "react_first_frame", "ws_connected", "ws_reconnected", "ready", "failed",
        "composer_editable", "composer_connected", "route_degraded",
        "direct_state", "first_write_route", "network_reachable", "lan_dial", "lan_open", "lan_close",
        "aux_dial", "aux_open", "lan_deferred", "aux_deferred", "carrier_wake",
    )

    fun allowedEvent(name: String) = !name.startsWith("web_") || name.removePrefix("web_") in webEvents

    fun allowed(key: String, value: Any?): Boolean = when (value) {
        is Number -> key in metrics && value.toDouble().isFinite()
        is Boolean -> key in metrics
        is String -> key in labels && value in values
        else -> false
    }
}
