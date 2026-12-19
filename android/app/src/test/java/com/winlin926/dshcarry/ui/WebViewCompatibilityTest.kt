package com.winlin926.dshcarry.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class WebViewCompatibilityTest {
    private val chrome88 =
        "Mozilla/5.0 (Linux; Android 10; Phone; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/88.0.4324.181 Mobile Safari/537.36"
    private val chrome94 =
        "Mozilla/5.0 (Linux; Android 12; Phone; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/94.0.4606.85 Mobile Safari/537.36"
    private val chrome99 =
        "Mozilla/5.0 (Linux; Android 14; SDY-AN00; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/99.0.4844.88 Mobile Safari/537.36"
    private val chrome114 =
        "Mozilla/5.0 (Linux; Android 13; Phone; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/114.0.5735.196 Mobile Safari/537.36"
    private val chrome120 =
        "Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.6099.144 Mobile Safari/537.36"

    @Test
    fun parsesChromiumMajorFromWebViewUserAgent() {
        assertEquals(88, WebViewCompatibility.chromeMajor(chrome88))
        assertEquals(99, WebViewCompatibility.chromeMajor(chrome99))
        assertEquals(120, WebViewCompatibility.chromeMajor(chrome120))
        assertEquals(101, WebViewCompatibility.chromeMajor("Mozilla/5.0 Chromium/101.0.4951.41 Safari/537.36"))
        assertEquals(null, WebViewCompatibility.chromeMajor(""))
        assertEquals(null, WebViewCompatibility.chromeMajor(null))
    }

    @Test
    fun chromeBelow106IsBlockedUpfront() {
        for (ua in listOf(chrome88, chrome94, chrome99)) {
            val decision = WebViewCompatibility.decide(ua, documentStartSupported = true)
            assertEquals(WebViewCompatibility.CompatMode.BLOCK_TOO_OLD, decision.mode)
            assertTrue(decision.needsPolyfills)
            assertTrue(decision.mustBlock)
        }
    }

    @Test
    fun oldWebViewWithoutDocumentStartIsBlocked() {
        val decision = WebViewCompatibility.decide(chrome114, documentStartSupported = false)
        assertEquals(WebViewCompatibility.CompatMode.BLOCK_TOO_OLD, decision.mode)
        assertTrue(decision.needsPolyfills)
        assertTrue(decision.mustBlock)
    }

    @Test
    fun oldWebViewWithDocumentStartSupportUsesDocumentStart() {
        val decision = WebViewCompatibility.decide(chrome114, documentStartSupported = true)
        assertEquals(WebViewCompatibility.CompatMode.DOCUMENT_START, decision.mode)
        assertTrue(decision.needsPolyfills)
        assertFalse(decision.mustBlock)
    }

    @Test
    fun modernWebViewNeedsNoCompatLayerEvenIfFeatureQueryFails() {
        val decision = WebViewCompatibility.decide(chrome120, documentStartSupported = false)
        assertEquals(WebViewCompatibility.CompatMode.NATIVE, decision.mode)
        assertFalse(decision.needsPolyfills)
        assertFalse(decision.mustBlock)
    }

    @Test
    fun unknownUserAgentRequiresDocumentStart() {
        val fallback = WebViewCompatibility.decide("OEM/1.0", documentStartSupported = false)
        assertEquals(WebViewCompatibility.CompatMode.BLOCK_TOO_OLD, fallback.mode)
        assertTrue(fallback.mustBlock)

        val injected = WebViewCompatibility.decide("OEM/1.0", documentStartSupported = true)
        assertEquals(WebViewCompatibility.CompatMode.DOCUMENT_START, injected.mode)
        assertFalse(injected.mustBlock)
    }

    @Test
    fun verifiesOnlySameOriginMainAppDocument() {
        val origin = "http://192.168.1.10:43128"
        assertTrue(WebViewCompatibility.isMainAppDocument("$origin/", origin))
        assertTrue(WebViewCompatibility.isMainAppDocument("$origin/index.html", origin))
        assertTrue(WebViewCompatibility.isMainAppDocument(origin, origin))
        assertFalse(WebViewCompatibility.isMainAppDocument("$origin/pair#pair=abc", origin))
        assertFalse(WebViewCompatibility.isMainAppDocument("$origin/hosts", origin))
        assertFalse(WebViewCompatibility.isMainAppDocument("https://example.com/", origin))
    }

    @Test
    fun compatScriptAndVerifyScriptCoverAllRequiredApisWithoutMarkerLockIn() {
        val script = WebViewCompatibility.COMPAT_SCRIPT
        val verify = WebViewCompatibility.VERIFY_SCRIPT
        for (api in listOf(
            "withResolvers",
            "Promise.try",
            "throwIfAborted",
            "AbortSignal.any",
            "AbortSignal.timeout",
            "URL.canParse",
            "URL.parse",
            "findLast",
            "findLastIndex",
            "toReversed",
            "toSorted",
            "toSpliced",
            "Array.prototype.with",
            "Array.fromAsync",
            "Object.groupBy",
            "Map.groupBy",
            WebViewCompatibility.COMPAT_MARKER,
        )) {
            assertTrue("compat script should define or mark $api", script.contains(api))
        }
        for (api in listOf(
            "Promise.withResolvers",
            "Promise.try",
            "AbortSignal.prototype.throwIfAborted",
            "AbortSignal.any",
            "AbortSignal.timeout",
            "URL.canParse",
            "URL.parse",
            "Array.prototype.findLast",
            "Array.prototype.findLastIndex",
            "Array.prototype.toReversed",
            "Array.prototype.toSorted",
            "Array.prototype.toSpliced",
            "Array.prototype.with",
            "Array.fromAsync",
            "Object.groupBy",
            "Map.groupBy",
            "__DSH_REMOTE_CONTROL__",
        )) {
            assertTrue("verification should check $api", verify.contains(api))
        }
        assertFalse("verification must accept server-injected polyfills without native marker", verify.contains(WebViewCompatibility.COMPAT_MARKER))
    }
}
