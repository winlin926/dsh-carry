package com.winlin926.dshcarry.net

import java.net.Inet6Address
import java.net.InetAddress
import java.net.URI
import java.net.URISyntaxException
import java.net.URLDecoder
import java.util.Locale

/**
 * Pure JVM URL policy shared by the WebView bridge, activities, and discovery.
 * Both HTTP and HTTPS origins are accepted for any host. Cleartext HTTP is unencrypted and
 * public HTTP pages lose some secure-context browser APIs, but they remain usable.
 */
object HostUrlPolicy {
    data class PairingUrl(
        val origin: String,
        val url: String,
        val lanHints: List<String> = emptyList(),
        val pairToken: String? = null,
        val fingerprint: String? = null,
        val relayHostId: String? = null,
    ) {
        val lanHint: String? get() = lanHints.firstOrNull()
    }

    private data class OriginParts(val scheme: String, val host: String, val port: Int)

    private const val PREVIEW_PREFIX = "/rc/workspace-preview/"
    private const val WORKSPACE_FILE_PATH = "/rc/workspace-file"

    fun isPrivateOrLoopbackHost(rawHost: String): Boolean {
        val host = normalizeHostLiteral(rawHost) ?: return false
        if (host == "localhost") return true
        if (host.endsWith(".local") && host.length > ".local".length) return true
        val ipv4 = parseIpv4(host)
        if (ipv4 != null) {
            val (a, b) = ipv4
            return a == 127 || a == 10 ||
                (a == 172 && b in 16..31) ||
                (a == 192 && b == 168) ||
                (a == 100 && b in 64..127)
        }
        return host.contains(':') && isIpv6Loopback(host)
    }

    /** Returns canonical scheme://host[:port] (no default port), or null when rejected. */
    fun normalizeHostOrigin(raw: String): String? {
        val parts = parseOriginParts(raw) ?: return null
        return formatOrigin(parts)
    }

    /** True only for a syntactically valid http:// or https:// URL; other schemes stay blocked in previews. */
    fun isHttpUrl(raw: String?): Boolean {
        if (raw == null) return false
        val scheme = parseUri(raw)?.scheme?.lowercase(Locale.ROOT)
        return scheme == "http" || scheme == "https"
    }

    /**
     * Accepts /pair#pair=<non-empty> or /pair#v=1&ticket=<non-empty>&key=<non-empty>.
     * Scheme follows normalizeHostOrigin: both HTTP and HTTPS are accepted for any host
     * (e.g. emulator http://10.0.2.2:<port>/pair#pair=... or a public http://host/pair link).
     */
    fun parsePairingUrl(raw: String): PairingUrl? {
        val input = raw.trim()
        if (input.isEmpty() || input.length > 8192) return null
        if (input.any { it.isWhitespace() || it.isISOControl() }) return null
        val uri = parseUri(input) ?: return null
        val scheme = uri.scheme?.lowercase(Locale.ROOT)
        if (scheme != "http" && scheme != "https") return null
        if (uri.rawUserInfo != null || uri.rawQuery != null) return null
        if (uri.rawPath != "/pair") return null
        val rawFragment = uri.rawFragment ?: return null
        if (rawFragment.isEmpty()) return null

        val origin = normalizeHostOrigin(input) ?: return null

        val params = parseFragmentParams(rawFragment) ?: return null
        if (params.containsKey("pair")) {
            if (!isValidTokenValue(params.getValue("pair"))) return null
        } else {
            if (params["v"] != "1") return null
            if (!params.containsKey("ticket") || !params.containsKey("key")) return null
            if (!isValidTokenValue(params.getValue("ticket"))) return null
            if (!isValidTokenValue(params.getValue("key"))) return null
        }
        val fingerprint = params["fp"]
        if (fingerprint != null && !Regex("[0-9a-f]{32}").matches(fingerprint)) return null
        val hints = listOf("lan", "lan2", "lan3", "lan4").mapNotNull { field ->
            val rawLan = params[field] ?: return@mapNotNull null
            val lan = normalizeHostOrigin(rawLan) ?: return@mapNotNull null
            val host = runCatching { URI(lan).host }.getOrNull().orEmpty()
            lan.takeIf { it != origin && isPrivateOrLoopbackHost(host) }
        }.distinct().take(3)
        val relayHostId = if ("pair" in params) null else runCatching {
            val key = java.util.Base64.getUrlDecoder().decode(params.getValue("key"))
            val digest = java.security.MessageDigest.getInstance("SHA-256").digest(key)
            java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(digest)
        }.getOrNull()
        return PairingUrl(origin, "$origin/pair#$rawFragment", hints, params["pair"], fingerprint, relayHostId)
    }

    /** A relay ticket never leaves the relay. Preserve only the gateway token on LAN. */
    fun lanPairingUrl(link: PairingUrl, target: String? = link.lanHint): String? {
        val lan = target?.takeIf { it in link.lanHints } ?: return null
        val token = link.pairToken ?: return null
        return "$lan/pair#pair=${java.net.URLEncoder.encode(token, "UTF-8")}"
    }

    /** Compares scheme + canonical host + effective port; paths/queries/fragments are ignored. */
    fun sameOrigin(a: String?, b: String?): Boolean {
        if (a == null || b == null) return false
        val pa = parseOriginParts(a) ?: return false
        val pb = parseOriginParts(b) ?: return false
        return pa.scheme == pb.scheme && pa.host == pb.host && pa.port == pb.port
    }

    /** Same-origin /rc/workspace-preview/<non-empty> navigation path. */
    fun isWorkspacePreviewPath(url: String, expectedOrigin: String): Boolean {
        if (!sameOrigin(url, expectedOrigin)) return false
        val uri = parseUri(url) ?: return false
        val scheme = uri.scheme?.lowercase(Locale.ROOT)
        if (scheme != "http" && scheme != "https") return false
        val path = uri.rawPath ?: return false
        return path.startsWith(PREVIEW_PREFIX) && path.length > PREVIEW_PREFIX.length
    }

    /** Same-origin preview URL accepted by PreviewActivity: preview path or workspace-file with a query. */
    fun isWorkspacePreviewUrl(url: String, expectedOrigin: String): Boolean {
        if (isWorkspacePreviewPath(url, expectedOrigin)) return true
        if (!sameOrigin(url, expectedOrigin)) return false
        val uri = parseUri(url) ?: return false
        val scheme = uri.scheme?.lowercase(Locale.ROOT)
        if (scheme != "http" && scheme != "https") return false
        return uri.rawPath == WORKSPACE_FILE_PATH && !uri.rawQuery.isNullOrEmpty()
    }

    private fun parseUri(raw: String): URI? {
        val input = raw.trim()
        if (input.isEmpty() || input.length > 8192) return null
        if (input.any { it.isWhitespace() || it.isISOControl() }) return null
        return try {
            URI(input)
        } catch (_: URISyntaxException) {
            null
        }
    }

    private fun parseOriginParts(raw: String): OriginParts? {
        val uri = parseUri(raw) ?: return null
        val scheme = uri.scheme?.lowercase(Locale.ROOT) ?: return null
        if (scheme != "http" && scheme != "https") return null
        if (uri.rawUserInfo != null) return null
        val rawHost = uri.host
        if (rawHost.isNullOrEmpty()) return null
        val authority = uri.rawAuthority ?: return null
        if (authority.endsWith(":")) return null

        val host: String
        if (rawHost.startsWith("[")) {
            if (!rawHost.endsWith("]")) return null
            val inner = rawHost.substring(1, rawHost.length - 1).lowercase(Locale.ROOT)
            val canonical = canonicalizeIpv6(inner) ?: return null
            host = "[$canonical]"
        } else {
            if (rawHost.contains(':')) return null
            var lower = rawHost.lowercase(Locale.ROOT)
            if (lower.endsWith(".")) lower = lower.dropLast(1)
            if (lower.isEmpty() || lower.contains(':')) return null
            val ipv4 = parseIpv4(lower)
            if (ipv4 == null) {
                // Reject shorthand/overflow numeric IPv4 forms so the policy cannot disagree with WebView.
                if (lower.all { it in '0'..'9' || it == '.' }) return null
                if (!isValidHostname(lower)) return null
            }
            host = lower
        }

        val port = uri.port
        if (port != -1 && port !in 1..65535) return null
        val effectivePort = if (port == -1) defaultPort(scheme) else port
        return OriginParts(scheme, host, effectivePort)
    }

    private fun formatOrigin(parts: OriginParts): String {
        val default = defaultPort(parts.scheme)
        return buildString {
            append(parts.scheme).append("://").append(parts.host)
            if (parts.port != default) append(':').append(parts.port)
        }
    }

    private fun defaultPort(scheme: String): Int = if (scheme == "https") 443 else 80

    private fun normalizeHostLiteral(rawHost: String): String? {
        var host = rawHost.trim().lowercase(Locale.ROOT)
        if (host.isEmpty() || host.length > 512) return null
        if (host.any { it.isWhitespace() || it.isISOControl() }) return null
        if (host.startsWith("[") && host.endsWith("]")) {
            host = host.substring(1, host.length - 1)
        } else if (host.contains('[') || host.contains(']')) {
            return null
        }
        if (host.contains(':')) return host
        if (host.endsWith(".")) host = host.dropLast(1)
        if (host.isEmpty() || host.contains(':')) return null
        return host
    }

    private fun parseIpv4(host: String): IntArray? {
        val parts = host.split('.')
        if (parts.size != 4) return null
        val out = IntArray(4)
        for (i in 0..3) {
            val part = parts[i]
            if (part.isEmpty() || part.length > 3) return null
            if (part.any { it !in '0'..'9' }) return null
            if (part.length > 1 && part[0] == '0') return null
            val value = part.toIntOrNull() ?: return null
            if (value !in 0..255) return null
            out[i] = value
        }
        return out
    }

    private fun isValidHostname(host: String): Boolean {
        if (host.isEmpty() || host.length > 253) return false
        val labels = host.split('.')
        return labels.all { label ->
            label.isNotEmpty() && label.length <= 63 &&
                label.first() != '-' && label.last() != '-' &&
                label.all { it in 'a'..'z' || it in '0'..'9' || it == '-' }
        }
    }

    private fun isIpv6Loopback(host: String): Boolean {
        if (host.contains('%')) return false
        return try {
            val address = InetAddress.getByName(host)
            address is Inet6Address && address.isLoopbackAddress
        } catch (_: Exception) {
            false
        }
    }

    private fun canonicalizeIpv6(inner: String): String? {
        if (inner.isEmpty() || inner.contains('%') || !inner.contains(':')) return null
        val address = try {
            InetAddress.getByName(inner)
        } catch (_: Exception) {
            return null
        }
        if (address !is Inet6Address) return null
        val bytes = address.address
        if (bytes.size != 16) return null
        val groups = IntArray(8) { i -> ((bytes[i * 2].toInt() and 0xff) shl 8) or (bytes[i * 2 + 1].toInt() and 0xff) }
        var bestStart = -1
        var bestLen = 0
        var i = 0
        while (i < 8) {
            if (groups[i] == 0) {
                var j = i
                while (j < 8 && groups[j] == 0) j++
                if (j - i > bestLen) {
                    bestStart = i
                    bestLen = j - i
                }
                i = j
            } else {
                i++
            }
        }
        if (bestLen < 2) bestStart = -1
        val out = StringBuilder()
        i = 0
        while (i < 8) {
            if (i == bestStart) {
                out.append("::")
                i += bestLen
                continue
            }
            if (out.isNotEmpty() && out.last() != ':') out.append(':')
            out.append(Integer.toHexString(groups[i]))
            i++
        }
        return out.toString()
    }

    private fun parseFragmentParams(rawFragment: String): Map<String, String>? {
        val params = LinkedHashMap<String, String>()
        for (segment in rawFragment.split('&')) {
            if (segment.isEmpty()) return null
            val eq = segment.indexOf('=')
            if (eq <= 0) return null
            val key = percentDecode(segment.substring(0, eq)) ?: return null
            val value = percentDecode(segment.substring(eq + 1)) ?: return null
            if (key.isEmpty() || value.isEmpty()) return null
            if (key.any { it.isWhitespace() || it.isISOControl() } || value.any { it.isWhitespace() || it.isISOControl() }) return null
            if (params.containsKey(key)) return null
            params[key] = value
        }
        return params
    }

    private fun percentDecode(value: String): String? = try {
        URLDecoder.decode(value, "UTF-8")
    } catch (_: IllegalArgumentException) {
        null
}

    private fun isValidTokenValue(value: String): Boolean =
        value.isNotEmpty() && value.length <= 4096 && value.none { it.isWhitespace() || it.isISOControl() }
}
