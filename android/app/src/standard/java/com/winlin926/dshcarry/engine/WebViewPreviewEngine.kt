package com.winlin926.dshcarry.engine

import android.graphics.Bitmap
import android.net.http.SslError
import android.view.View
import android.view.ViewGroup
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import com.winlin926.dshcarry.net.HostUrlPolicy
import java.io.ByteArrayInputStream
import java.util.Locale

/** Isolated preview WebView without any JS bridge for the `standard` flavor. */
internal class WebViewPreviewEngine(
    activity: ComponentActivity,
    private val host: PreviewEngineHost,
    backgroundColor: Int,
) : PreviewBrowserEngine {
    private val webView: WebView = WebView(activity)

    override val view: View
        get() = webView

    init {
        webView.layoutParams = ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT,
        )
        webView.setBackgroundColor(backgroundColor)
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            allowFileAccessFromFileURLs = false
            allowUniversalAccessFromFileURLs = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            setSupportMultipleWindows(false)
            javaScriptCanOpenWindowsAutomatically = false
        }
        // Deliberately NO addJavascriptInterface on this isolated preview WebView.
        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return true
                val scheme = uri.scheme?.lowercase(Locale.ROOT)
                if (scheme != "http" && scheme != "https") return true
                val url = uri.toString()
                return !(HostUrlPolicy.sameOrigin(url, host.expectedOrigin) && HostUrlPolicy.isWorkspacePreviewPath(url, host.expectedOrigin))
            }

            override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? {
                val uri = request?.url ?: return null
                val scheme = uri.scheme?.lowercase(Locale.ROOT)
                if (scheme == "http" || scheme == "https") {
                    val url = uri.toString()
                    if (!HostUrlPolicy.sameOrigin(url, host.expectedOrigin)) return forbiddenResponse()
                    if (request.isForMainFrame) {
                        val initialWithoutFragment = host.initialUrl.substringBefore('#')
                        val allowedMain = url == initialWithoutFragment || HostUrlPolicy.isWorkspacePreviewPath(url, host.expectedOrigin)
                        if (!allowedMain) return forbiddenResponse()
                    }
                    return null
                }
                if (scheme == "file" || scheme == "content") return forbiddenResponse()
                return null
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                if (url != null && HostUrlPolicy.isWorkspacePreviewUrl(url, host.expectedOrigin)) {
                    host.onUrlChanged(url)
                    host.onTitleChanged(null)
                }
            }

            override fun doUpdateVisitedHistory(view: WebView?, url: String?, isReload: Boolean) {
                super.doUpdateVisitedHistory(view, url, isReload)
                if (url != null && HostUrlPolicy.isWorkspacePreviewUrl(url, host.expectedOrigin)) {
                    host.onUrlChanged(url)
                }
            }

            override fun onReceivedSslError(view: WebView?, handler: SslErrorHandler, error: SslError?) {
                handler.cancel()
                host.onSslError()
            }

            override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
                if (request?.isForMainFrame == true) {
                    host.onLoadError(error?.errorCode ?: 0)
                }
            }
        }
        webView.webChromeClient = object : WebChromeClient() {
            override fun onReceivedTitle(view: WebView?, title: String?) {
                super.onReceivedTitle(view, title)
                host.onTitleChanged(title?.trim()?.takeIf { it.isNotEmpty() })
            }
        }
    }

    override fun setBackgroundColor(color: Int) {
        webView.setBackgroundColor(color)
    }

    override fun ensureLayoutParams() {
        val lp = webView.layoutParams
        if (lp == null || lp.width != ViewGroup.LayoutParams.MATCH_PARENT || lp.height != ViewGroup.LayoutParams.MATCH_PARENT) {
            webView.layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
        }
    }

    override fun loadInitial() {
        webView.loadUrl(host.initialUrl)
    }

    override fun reloadOrLoadInitial() {
        val current = webView.url
        if (current != null) webView.reload() else webView.loadUrl(host.initialUrl)
    }

    override fun canGoBack(): Boolean = webView.canGoBack()

    override fun goBack() {
        webView.goBack()
    }

    override fun onResume() {
        webView.onResume()
    }

    override fun onPause() {
        webView.onPause()
    }

    override fun destroy() {
        webView.stopLoading()
        webView.destroy()
    }

    private fun forbiddenResponse(): WebResourceResponse = WebResourceResponse(
        "text/plain",
        "utf-8",
        403,
        "Forbidden",
        emptyMap(),
        ByteArrayInputStream(ByteArray(0)),
    )
}
