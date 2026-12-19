package com.winlin926.dshcarry.ui

import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.net.http.SslError
import android.os.Bundle
import android.view.ViewGroup
import android.webkit.SslErrorHandler
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.winlin926.dshcarry.BuildConfig
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.net.HostUrlPolicy
import java.io.ByteArrayInputStream
import java.util.Locale

/**
 * Isolated preview WebView. This activity never calls addJavascriptInterface.
 * Only same-origin /rc/workspace-preview/... navigations and same-origin requests are loaded.
 */
class PreviewActivity : ComponentActivity() {
    private var expectedOrigin: String = ""
    private var initialUrl: String? = null
    private var invalidLaunchMessage: String? = null
    private var previewWebView: WebView? = null
    private var currentUrl by mutableStateOf<String?>(null)
    private var previewError by mutableStateOf<String?>(null)
    private var previewTitle by mutableStateOf<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        parseLaunchIntent(intent)
        if (BuildConfig.DEBUG) {
            WebView.setWebContentsDebuggingEnabled(true)
        }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val wv = previewWebView
                if (wv != null && wv.canGoBack()) wv.goBack() else finish()
            }
        })
        setContent {
            DshCarryTheme {
                PreviewScreen()
            }
        }
    }

    private fun parseLaunchIntent(intent: Intent?) {
        val originRaw = intent?.getStringExtra(EXTRA_EXPECTED_ORIGIN)
        val urlRaw = intent?.getStringExtra(EXTRA_PREVIEW_URL)
        val origin = originRaw?.let { HostUrlPolicy.normalizeHostOrigin(it) }
        if (origin == null) {
            invalidLaunchMessage = getString(R.string.preview_error_invalid_origin)
            return
        }
        expectedOrigin = origin
        if (urlRaw != null && HostUrlPolicy.isWorkspacePreviewUrl(urlRaw, origin)) {
            initialUrl = urlRaw
            currentUrl = urlRaw
        } else {
            invalidLaunchMessage = getString(R.string.preview_error_invalid_url)
        }
    }

    @Composable
    private fun PreviewScreen() {
        val pageBackground = dshPageBackground()
        val title = previewTitle?.takeIf { it.isNotBlank() } ?: stringResource(R.string.preview_title_default)
        Column(
            modifier = Modifier
                .fillMaxSize()
                .background(pageBackground)
                .statusBarsPadding()
                .navigationBarsPadding()
                .imePadding(),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth().height(48.dp).padding(horizontal = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                IconButton(onClick = { finish() }) {
                    Icon(
                        painter = painterResource(R.drawable.ic_arrow_back),
                        contentDescription = stringResource(R.string.action_back),
                        tint = MaterialTheme.colorScheme.onBackground,
                        modifier = Modifier.size(22.dp),
                    )
                }
                Text(
                    title,
                    modifier = Modifier.weight(1f).padding(horizontal = 4.dp),
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    color = MaterialTheme.colorScheme.onBackground,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                val externalEnabled = canOpenInBrowser()
                IconButton(onClick = { openInBrowser() }, enabled = externalEnabled) {
                    Icon(
                        painter = painterResource(R.drawable.ic_open_external),
                        contentDescription = stringResource(R.string.preview_open_in_browser),
                        tint = MaterialTheme.colorScheme.onBackground.copy(alpha = if (externalEnabled) 1f else 0.38f),
                        modifier = Modifier.size(21.dp),
                    )
                }
            }
            HorizontalDivider(
                thickness = 1.dp,
                color = MaterialTheme.colorScheme.outlineVariant,
            )
            Box(modifier = Modifier.fillMaxWidth().weight(1f)) {
                if (expectedOrigin.isNotEmpty() && initialUrl != null) {
                    AndroidView(
                        factory = { createPreviewWebView(pageBackground.toArgb()) },
                        update = { wv ->
                            wv.setBackgroundColor(pageBackground.toArgb())
                            val lp = wv.layoutParams
                            if (lp == null || lp.width != ViewGroup.LayoutParams.MATCH_PARENT || lp.height != ViewGroup.LayoutParams.MATCH_PARENT) {
                                wv.layoutParams = ViewGroup.LayoutParams(
                                    ViewGroup.LayoutParams.MATCH_PARENT,
                                    ViewGroup.LayoutParams.MATCH_PARENT,
                                )
                            }
                        },
                        modifier = Modifier.fillMaxSize(),
                    )
                    previewError?.let { message ->
                        ErrorOverlay(
                            message = message,
                            onRetry = { retryPreview() },
                            onBack = { finish() },
                        )
                    }
                } else {
                    ErrorOverlay(
                        message = invalidLaunchMessage ?: stringResource(R.string.preview_error_unable_to_open),
                        onRetry = null,
                        onBack = { finish() },
                    )
                }
            }
        }
    }

    private fun canOpenInBrowser(): Boolean {
        val url = currentUrl ?: return false
        return HostUrlPolicy.isWorkspacePreviewUrl(url, expectedOrigin)
    }

    private fun openInBrowser() {
        val url = currentUrl ?: return
        if (!HostUrlPolicy.isWorkspacePreviewUrl(url, expectedOrigin)) return
        val uri = Uri.parse(url)
        val scheme = uri.scheme?.lowercase(Locale.ROOT)
        if (scheme != "http" && scheme != "https") return
        try {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, getString(R.string.toast_no_browser), Toast.LENGTH_SHORT).show()
        } catch (_: SecurityException) {
            Toast.makeText(this, getString(R.string.toast_browser_blocked), Toast.LENGTH_SHORT).show()
        }
    }

    private fun createPreviewWebView(backgroundColor: Int): WebView {
        val wv = WebView(this)
        // Chromium derives the initial viewport from layout params; wrap_content can yield a 0-height viewport.
        wv.layoutParams = ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT,
        )
        wv.setBackgroundColor(backgroundColor)
        wv.settings.apply {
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
        wv.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return true
                val scheme = uri.scheme?.lowercase(Locale.ROOT)
                if (scheme != "http" && scheme != "https") return true
                val url = uri.toString()
                return !(HostUrlPolicy.sameOrigin(url, expectedOrigin) && HostUrlPolicy.isWorkspacePreviewPath(url, expectedOrigin))
            }

            override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? {
                val uri = request?.url ?: return null
                val scheme = uri.scheme?.lowercase(Locale.ROOT)
                if (scheme == "http" || scheme == "https") {
                    val url = uri.toString()
                    if (!HostUrlPolicy.sameOrigin(url, expectedOrigin)) return forbiddenResponse()
                    if (request?.isForMainFrame == true) {
                        val initialWithoutFragment = initialUrl?.substringBefore('#')
                        val allowedMain = url == initialWithoutFragment || HostUrlPolicy.isWorkspacePreviewPath(url, expectedOrigin)
                        if (!allowedMain) return forbiddenResponse()
                    }
                    return null
                }
                if (scheme == "file" || scheme == "content") return forbiddenResponse()
                return null
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                if (url != null && HostUrlPolicy.isWorkspacePreviewUrl(url, expectedOrigin)) {
                    currentUrl = url
                    previewTitle = null
                }
            }

            override fun doUpdateVisitedHistory(view: WebView?, url: String?, isReload: Boolean) {
                super.doUpdateVisitedHistory(view, url, isReload)
                if (url != null && HostUrlPolicy.isWorkspacePreviewUrl(url, expectedOrigin)) currentUrl = url
            }

            override fun onReceivedSslError(view: WebView?, handler: SslErrorHandler, error: SslError?) {
                // Security invariant: never call handler.proceed().
                handler.cancel()
                previewError = getString(R.string.preview_error_ssl)
            }

            override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
                if (request?.isForMainFrame == true) {
                    previewError = getString(R.string.preview_error_load_failed, error?.errorCode ?: 0)
                }
            }
        }
        wv.webChromeClient = object : WebChromeClient() {
            override fun onReceivedTitle(view: WebView?, title: String?) {
                super.onReceivedTitle(view, title)
                previewTitle = title?.trim()?.takeIf { it.isNotEmpty() }
            }
        }
        previewWebView = wv
        wv.loadUrl(initialUrl!!)
        return wv
    }

    private fun forbiddenResponse(): WebResourceResponse = WebResourceResponse(
        "text/plain",
        "utf-8",
        403,
        "Forbidden",
        emptyMap(),
        ByteArrayInputStream(ByteArray(0)),
    )

    private fun retryPreview() {
        previewError = null
        val wv = previewWebView ?: return
        val current = wv.url
        if (current != null) wv.reload() else initialUrl?.let { wv.loadUrl(it) }
    }

    override fun onPause() {
        super.onPause()
        previewWebView?.onPause()
    }

    override fun onResume() {
        super.onResume()
        previewWebView?.onResume()
    }

    override fun onDestroy() {
        previewWebView?.let { wv ->
            wv.stopLoading()
            wv.destroy()
        }
        previewWebView = null
        super.onDestroy()
    }

    companion object {
        const val EXTRA_PREVIEW_URL = "preview_url"
        const val EXTRA_EXPECTED_ORIGIN = "expected_origin"
    }
}
