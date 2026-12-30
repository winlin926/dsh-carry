package com.winlin926.dshcarry.data

import com.winlin926.dshcarry.model.ConnectionMode
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRoute
import com.winlin926.dshcarry.model.HostRouteType
import com.winlin926.dshcarry.model.distinctRoutes
import com.winlin926.dshcarry.model.parseHostRoutes
import com.winlin926.dshcarry.net.HostUrlPolicy
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.net.URI

private const val LEGACY_DISCOVERY_NAME = "DeepSeek Harness"

/** Absent preferences mean first use. A damaged list must never become the basis of a write. */
internal fun decodeHosts(raw: String?): Map<String, HostRecord>? {
    if (raw == null) return emptyMap()
    val array = try { JSONArray(raw) } catch (_: JSONException) { return null }
    val out = linkedMapOf<String, HostRecord>()
    for (i in 0 until array.length()) {
        val obj = array.optJSONObject(i) ?: return null
        val id = obj.optString("id", "").takeIf { it.isNotBlank() } ?: return null
        val origin = HostUrlPolicy.normalizeHostOrigin(obj.optString("origin", "")) ?: return null
        val fallbackName = URI(origin).host
        val name = cleanName(obj.optString("name", "")) ?: fallbackName
        // Records written before customName existed: only known auto-generated names are safe to refresh.
        val customName = if (obj.has("customName")) {
            obj.optBoolean("customName", false)
        } else {
            name != fallbackName && name != LEGACY_DISCOVERY_NAME
        }
        val kind = normalizeKind(obj.optString("kind", "")) ?: HostRecord.KIND_GATEWAY
        val fingerprint = if (obj.isNull("fingerprint")) null else obj.optString("fingerprint", "").takeIf { it.isNotBlank() }
        val lastUsedAt = obj.optLong("lastUsedAt", 0L)
        val minAppVersion = if (obj.isNull("minAppVersion")) null else cleanVersion(obj.optString("minAppVersion", ""))
        val recommendedAppVersion = if (obj.isNull("recommendedAppVersion")) null else cleanVersion(obj.optString("recommendedAppVersion", ""))
        if (origin in out) continue
        out[origin] = HostRecord(
            id = id,
            name = name,
            origin = origin,
            kind = kind,
            fingerprint = fingerprint,
            lastUsedAt = lastUsedAt,
            routes = parseHostRoutes(obj.optJSONArray("routes")),
            customName = customName,
            minAppVersion = minAppVersion,
            recommendedAppVersion = recommendedAppVersion,
            mode = ConnectionMode.fromWire(obj.optString("connectionMode")),
            computerFingerprint = obj.optString("computerFingerprint", "").takeIf { it.isNotBlank() },
            recoveredLan = HostUrlPolicy.normalizeHostOrigin(obj.optString("recoveredLan", ""))
                ?.takeIf { it.startsWith("http://") && it != origin },
        )
    }
    return out
}

internal fun encodeHosts(records: Collection<HostRecord>): String {
    val array = JSONArray()
    for (record in records) {
        val obj = JSONObject()
        obj.put("id", record.id)
        obj.put("name", record.name)
        obj.put("origin", record.origin)
        obj.put("kind", record.kind)
        obj.put("customName", record.customName)
        if (record.fingerprint != null) obj.put("fingerprint", record.fingerprint)
        if (record.minAppVersion != null) obj.put("minAppVersion", record.minAppVersion)
        if (record.recommendedAppVersion != null) obj.put("recommendedAppVersion", record.recommendedAppVersion)
        obj.put("connectionMode", record.mode.wire)
        record.computerFingerprint?.let { obj.put("computerFingerprint", it) }
        record.recoveredLan?.let { obj.put("recoveredLan", it) }
        obj.put("lastUsedAt", record.lastUsedAt)
        val routes = JSONArray()
        for (route in record.routes) {
            routes.put(JSONObject().put("type", route.type.wire).put("origin", route.origin))
        }
        obj.put("routes", routes)
        array.put(obj)
    }
    return array.toString()
}

internal fun cleanName(raw: String?): String? =
    raw?.filterNot { it.isISOControl() }?.trim()?.take(80)?.takeIf { it.isNotEmpty() }

internal fun cleanVersion(raw: String?): String? =
    raw?.filterNot { it.isISOControl() }?.trim()?.take(64)?.takeIf { it.isNotEmpty() }

internal fun normalizeKind(raw: String?): String? =
    raw?.trim()?.lowercase()?.takeIf { it in HostRecord.KINDS }

internal fun mergeDiscovery(
    existing: HostRecord,
    cleanName: String?,
    cleanKind: String?,
    cleanFingerprint: String?,
    cleanRoutes: List<HostRoute>?,
    cleanMinApp: String?,
    cleanRecApp: String?,
    allowFingerprintChange: Boolean,
): HostRecord? {
    if (!allowFingerprintChange && existing.fingerprint != null && existing.fingerprint != cleanFingerprint) return null
    val identityChanged = cleanFingerprint != null && existing.fingerprint != null &&
        existing.fingerprint != cleanFingerprint
    val routes = when {
        identityChanged -> cleanRoutes ?: emptyList()
        cleanRoutes != null && existing.computerFingerprint != null ->
            (cleanRoutes + existing.routes.filter { it.type == HostRouteType.PUBLIC }).distinctRoutes()
        else -> cleanRoutes ?: existing.routes
    }
    return existing.copy(
        name = if (existing.customName) existing.name else cleanName ?: existing.name,
        kind = cleanKind ?: existing.kind,
        fingerprint = if (identityChanged) cleanFingerprint else cleanFingerprint ?: existing.fingerprint,
        computerFingerprint = if (identityChanged) null else existing.computerFingerprint,
        recoveredLan = if (allowFingerprintChange) null else existing.recoveredLan,
        routes = routes,
        minAppVersion = cleanMinApp ?: existing.minAppVersion,
        recommendedAppVersion = cleanRecApp ?: existing.recommendedAppVersion,
    )
}
