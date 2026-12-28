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
    val mode: ConnectionMode = ConnectionMode.AUTO,
    /** The relay node and the computer it currently serves have different identities. */
    val computerFingerprint: String? = null,
) {
    val effectiveRoutes = if (routes.any { it.origin == origin }) routes
        else listOf(HostRoute(HostRouteType.forHost(kind, origin), origin)) + routes
    val allowedRoutes = if (mode == ConnectionMode.AUTO) effectiveRoutes else effectiveRoutes.filter { mode.allows(it.type) }

    fun fingerprintFor(target: String): String? =
        if (kind == KIND_SERVICE && target == origin) fingerprint else computerFingerprint ?: fingerprint

    fun allows(target: String) = allowedRoutes.any { it.origin == target }

    /** A saved workspace belongs to a pairing and its computer, independent of the display name. */
    fun canResume(previous: HostRecord, entry: String) =
        id == previous.id && origin == previous.origin && kind == previous.kind &&
            fingerprint == previous.fingerprint && computerFingerprint == previous.computerFingerprint && allows(entry)

    companion object {
        const val KIND_GATEWAY = "gateway"
        const val KIND_SERVICE = "service"
        const val KIND_LAN = "lan"
        val KINDS = setOf(KIND_GATEWAY, KIND_SERVICE, KIND_LAN)
    }
}
