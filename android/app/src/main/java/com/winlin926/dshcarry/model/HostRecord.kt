package com.winlin926.dshcarry.model

/** Non-secret host metadata persisted by HostStore. Never add cookies, tickets, or tokens here. */
data class HostRecord(
    val id: String,
    val name: String,
    val origin: String,
    val kind: String,
    val fingerprint: String? = null,
    val lastUsedAt: Long = 0L,
    /** Advertised candidate origins for this same host; empty falls back to [origin]. */
    val routes: List<HostRoute> = emptyList(),
    /** True once renamed on this phone; advertised names then leave [name] untouched. */
    val customName: Boolean = false,
    /** Optional minimum Android App version required by this host's plugin. */
    val minAppVersion: String? = null,
    /** Optional recommended Android App version advertised by this host's plugin. */
    val recommendedAppVersion: String? = null,
    /** Optional user-selected route origin; null means automatic fastest-route selection. */
    val preferredRouteOrigin: String? = null,
) {
    companion object {
        const val KIND_GATEWAY = "gateway"
        const val KIND_SERVICE = "service"
        const val KIND_LAN = "lan"
        val KINDS = setOf(KIND_GATEWAY, KIND_SERVICE, KIND_LAN)
    }
}
