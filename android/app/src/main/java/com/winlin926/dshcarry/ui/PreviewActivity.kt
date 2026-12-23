package com.winlin926.dshcarry.ui

import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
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
 * Isolated preview activity. It never attaches a JS/WebExtension native bridge.
 * Top-level http/https links and third-party iframes may load here; file/content remain blocked.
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
    private var previewProgress by mutableStateOf(0)
    private var previewProgressVisible by mutableStateOf(false)
    private var progressGeneration = 0L
    private val mainHandler = Handler(Looper.getMainLooper())

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        syncSystemBarIcons()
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
        val progressTarget = previewProgress.coerceIn(0, 100) / 100f
        val animatedProgress by animateFloatAsState(
            targetValue = progressTarget,
            animationSpec = tween(durationMillis = 350, easing = FastOutSlowInEasing),
            label = "preview-progress",
        )
        val animatedProgressAlpha by animateFloatAsState(
            targetValue = if (previewProgressVisible) 1f else 0f,
            animationSpec = tween(durationMillis = 250),
            label = "preview-progress-alpha",
        )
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
                IconButton(onClick = {
                    val active = engine
                    if (active != null && active.canGoBack()) active.goBack() else finish()
                }) {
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
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(1.dp)
                    .background(MaterialTheme.colorScheme.outlineVariant),
            ) {
                if (animatedProgress > 0f) {
                    Box(
                        modifier = Modifier
                            .align(Alignment.TopStart)
                            .fillMaxWidth(animatedProgress.coerceIn(0f, 1f))
                            .height(2.5.dp)
                            .background(MaterialTheme.colorScheme.primary.copy(alpha = animatedProgressAlpha)),
                    )
                }
            }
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
                            title = stringResource(R.string.preview_error_title),
                            backLabel = stringResource(R.string.preview_action_back_to_session),
                            iconRes = R.drawable.ic_error_file,
                        )
                    }
                } else {
                    ErrorOverlay(
                        message = invalidLaunchMessage ?: stringResource(R.string.preview_error_unable_to_open),
                        onRetry = null,
                        onBack = { finish() },
                        title = stringResource(R.string.preview_error_title),
                        backLabel = stringResource(R.string.preview_action_back_to_session),
                        iconRes = R.drawable.ic_error_file,
                    )
                }
            }
        }
    }

    override fun onUrlChanged(url: String) {
        currentUrl = url
    }

    override fun onLoadStarted() {
        mainHandler.post {
            progressGeneration++
            previewError = null
            previewProgress = 0
            previewProgressVisible = true
        }
    }

    override fun onProgressChanged(progress: Int) {
        mainHandler.post {
            if (!previewProgressVisible) return@post
            previewProgress = progress.coerceIn(0, 100)
        }
    }

    override fun onLoadFinished(success: Boolean) {
        mainHandler.post {
            if (!success) {
                previewProgressVisible = false
                return@post
            }
            previewProgress = 100
            val generation = ++progressGeneration
            mainHandler.postDelayed({
                if (generation == progressGeneration) previewProgressVisible = false
            }, 420)
        }
    }

    override fun onTitleChanged(title: String?) {
        previewTitle = title
    }

    private var engineStopped = false

    override fun onEngineStopped() {
        engineStopped = true
        previewProgressVisible = false
        previewError = getString(R.string.session_engine_error)
    }

    override fun onSslError() {
        mainHandler.post {
            previewProgressVisible = false
            previewError = getString(R.string.preview_error_ssl)
        }
    }

    override fun onLoadError(errorCode: Int) {
        mainHandler.post {
            previewProgressVisible = false
            previewError = getString(R.string.preview_error_load_failed, errorCode)
        }
    }

    private fun canOpenInBrowser(): Boolean {
        return HostUrlPolicy.isHttpUrl(currentUrl)
    }

    private fun openInBrowser() {
        val url = currentUrl ?: return
        if (!HostUrlPolicy.isHttpUrl(url)) return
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
        if (engineStopped) {
            recreate()
            return
        }
        previewError = null
        previewProgress = 0
        previewProgressVisible = true
        engine?.reloadOrLoadInitial()
    }

    override fun onPause() {
        super.onPause()
        engine?.onPause()
    }

    override fun onResume() {
        super.onResume()
        syncSystemBarIcons()
        engine?.onResume()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        syncSystemBarIcons()
    }

    override fun onDestroy() {
        mainHandler.removeCallbacksAndMessages(null)
        engine?.destroy()
        engine = null
        super.onDestroy()
    }

    companion object {
        const val EXTRA_PREVIEW_URL = "preview_url"
        const val EXTRA_EXPECTED_ORIGIN = "expected_origin"
    }
}
