package com.winlin926.dshcarry.engine

import android.net.Uri
import android.webkit.CookieManager

/** System WebView CookieManager implementation for the `standard` flavor. */
internal object WebViewCookieStore : EngineCookieStore {
    override fun getCookieHeader(urlOrOrigin: String): String? = try {
        CookieManager.getInstance().getCookie(urlOrOrigin)
    } catch (_: RuntimeException) {
        null
    }

    override fun clearForOrigin(origin: String) {
        val manager = CookieManager.getInstance()
        val host = Uri.parse(origin).host ?: return
        val paths = listOf("/", "/rc", "/rc/workspace-preview", "/rc/workspace-file")
        val names = LinkedHashSet<String>()
        for (path in paths) {
            val cookie = manager.getCookie(origin + path) ?: continue
            for (part in cookie.split(';')) {
                val name = part.substringBefore('=', "").trim()
                if (name.isNotEmpty()) names.add(name)
            }
        }
        if (names.isNotEmpty()) {
            val isIp = host.contains(':') || host.matches(Regex("^\\d{1,3}(\\.\\d{1,3}){3}$"))
            val domains = mutableListOf<String>()
            if (!isIp && host.contains('.')) {
                val labels = host.split('.')
                for (i in 0 until labels.size - 1) {
                    val suffix = labels.subList(i, labels.size).joinToString(".")
                    domains.add(suffix)
                    domains.add(".$suffix")
                }
            }
            val expires = "Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT"
            val secureSuffix = if (origin.startsWith("https://", ignoreCase = true)) "; Secure" else ""
            for (name in names) {
                val safeName = name.replace(Regex("[;\\r\\n]"), "")
                if (safeName.isEmpty()) continue
                for (path in paths) {
                    manager.setCookie(origin, "$safeName=; $expires; Path=$path$secureSuffix")
                    for (domain in domains) {
                        manager.setCookie(origin, "$safeName=; $expires; Path=$path; Domain=$domain$secureSuffix")
                    }
                }
            }
        }
        manager.flush()
    }

    override fun flush() {
        runCatching { CookieManager.getInstance().flush() }
    }
}
