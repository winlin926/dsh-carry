package com.winlin926.dshcarry.model

/** Non-secret host metadata persisted by HostStore. Never add cookies, tickets, or tokens here. */
data class HostRecord(
    val id: String,
    val name: String,
    val origin: String,
    val kind: String,
    val fingerprint: String? = null,
    val lastUsedAt: Long = 0L,
) {
    companion object {
        const val KIND_GATEWAY = "gateway"
        const val KIND_SERVICE = "service"
        const val KIND_LAN = "lan"
        val KINDS = setOf(KIND_GATEWAY, KIND_SERVICE, KIND_LAN)
    }
}
