package com.winlin926.dshcarry.ui

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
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
import com.winlin926.dshcarry.engine.BrowserEngineFactory
import com.winlin926.dshcarry.engine.PreviewBrowserEngine
import com.winlin926.dshcarry.engine.PreviewEngineHost
import com.winlin926.dshcarry.net.HostUrlPolicy
import java.util.Locale

/**
 * Isolated preview activity. Neither flavor attaches any JS/WebExtension native bridge.
 * Only same-origin /rc/workspace-preview/... navigations are allowed.
 */
class PreviewActivity : ComponentActivity(), PreviewEngineHost {
    override var expectedOrigin: String = ""
        private set
    private var initialUrlValue: String? = null
    override val initialUrl: String
        get() = initialUrlValue.orEmpty()

    private var invalidLaunchMessage: String? = null
    private var engine: PreviewBrowserEngine? = null
    private var currentUrl by mutableStateOf<String?>(null)
    private var previewError by mutableStateOf<String?>(null)
    private var previewTitle by mutableStateOf<String?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        parseLaunchIntent(intent)
        if (BuildConfig.DEBUG) {
            BrowserEngineFactory.enableDebugInspection()
        }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val active = engine
                if (active != null && active.canGoBack()) active.goBack() else finish()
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
            initialUrlValue = urlRaw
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
                if (expectedOrigin.isNotEmpty() && initialUrlValue != null) {
                    AndroidView(
                        factory = {
                            val created = BrowserEngineFactory.createPreviewEngine(
                                activity = this@PreviewActivity,
                                host = this@PreviewActivity,
                                backgroundColor = pageBackground.toArgb(),
                            )
                            engine = created
                            created.loadInitial()
                            created.view
                        },
                        update = {
                            engine?.let { active ->
                                active.setBackgroundColor(pageBackground.toArgb())
                                active.ensureLayoutParams()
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

    override fun onUrlChanged(url: String) {
        currentUrl = url
    }

    override fun onTitleChanged(title: String?) {
        previewTitle = title
    }

    override fun onSslError() {
        previewError = getString(R.string.preview_error_ssl)
    }

    override fun onLoadError(errorCode: Int) {
        previewError = getString(R.string.preview_error_load_failed, errorCode)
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

    private fun retryPreview() {
        previewError = null
        engine?.reloadOrLoadInitial()
    }

    override fun onPause() {
        super.onPause()
        engine?.onPause()
    }

    override fun onResume() {
        super.onResume()
        engine?.onResume()
    }

    override fun onDestroy() {
        engine?.destroy()
        engine = null
        super.onDestroy()
    }

    companion object {
        const val EXTRA_PREVIEW_URL = "preview_url"
        const val EXTRA_EXPECTED_ORIGIN = "expected_origin"
    }
}
