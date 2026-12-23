package com.winlin926.dshcarry.engine

import android.net.Uri
import android.view.View
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import com.winlin926.dshcarry.net.HostUrlPolicy
import org.mozilla.geckoview.AllowOrDeny
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.GeckoSessionSettings
import org.mozilla.geckoview.WebRequestError
import java.util.Locale

/**
 * Isolated preview GeckoView session. Never registers any WebExtension message delegate,
 * so `window.dshCarryNative` is never exposed inside preview pages.
 */
internal class GeckoPreviewEngine(
    activity: ComponentActivity,
    private val host: PreviewEngineHost,
    backgroundColor: Int,
) : PreviewBrowserEngine {
    private val runtime = BrowserEngineFactory.runtime(activity)
    private val geckoView = BrowserEngineFactory.createPreviewView(activity)
    private val session: GeckoSession
    private var canNavigateBack = false
    private var currentUrl: String? = null
    private var pendingWindowLoad: String? = null

    override val view: View
        get() = geckoView

    init {
        geckoView.layoutParams = ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT,
        )
        geckoView.setBackgroundColor(backgroundColor)
        geckoView.coverUntilFirstPaint(backgroundColor)

        val settings = GeckoSessionSettings.Builder()
            .usePrivateMode(false)
            .allowJavascript(true)
            .viewportMode(GeckoSessionSettings.VIEWPORT_MODE_MOBILE)
            .userAgentMode(GeckoSessionSettings.USER_AGENT_MODE_MOBILE)
            .build()
        session = GeckoSession(settings)
        // Deliberately NO webExtensionController.setMessageDelegate on this preview session.
        session.navigationDelegate = object : GeckoSession.NavigationDelegate {
            override fun onCanGoBack(session: GeckoSession, canGoBack: Boolean) {
                canNavigateBack = canGoBack
            }

            override fun onLocationChange(
                session: GeckoSession,
                url: String?,
                perms: MutableList<GeckoSession.PermissionDelegate.ContentPermission>,
                hasUserGesture: Boolean,
            ) {
                currentUrl = url
                if (url != null && HostUrlPolicy.isHttpUrl(url)) {
                    host.onUrlChanged(url)
                }
            }

            override fun onLoadRequest(
                session: GeckoSession,
                request: GeckoSession.NavigationDelegate.LoadRequest,
            ): GeckoResult<AllowOrDeny>? {
                if (!HostUrlPolicy.isHttpUrl(request.uri)) return GeckoResult.fromValue(AllowOrDeny.DENY)
                if (request.target == GeckoSession.NavigationDelegate.TARGET_WINDOW_NEW) {
                    // GeckoView only routes target=_blank/window.open into this session when the new-window load is
                    // started here; onNewSession below stays as the fallback for requests that bypass this target.
                    pendingWindowLoad = request.uri
                    session.loadUri(request.uri)
                }
                return GeckoResult.fromValue(AllowOrDeny.ALLOW)
            }

            override fun onSubframeLoadRequest(
                session: GeckoSession,
                request: GeckoSession.NavigationDelegate.LoadRequest,
            ): GeckoResult<AllowOrDeny>? {
                val uri = Uri.parse(request.uri)
                val scheme = uri.scheme?.lowercase(Locale.ROOT)
                if (scheme == "file" || scheme == "content") {
                    return GeckoResult.fromValue(AllowOrDeny.DENY)
                }
                return GeckoResult.fromValue(AllowOrDeny.ALLOW)
            }

            override fun onNewSession(session: GeckoSession, uri: String): GeckoResult<GeckoSession>? {
                // target=_blank / window.open(): keep the target inside this isolated preview session so back still works.
                if (pendingWindowLoad == uri) {
                    pendingWindowLoad = null
                } else if (HostUrlPolicy.isHttpUrl(uri)) {
                    geckoView.post {
                        if (currentUrl != uri) session.loadUri(uri)
                    }
                }
                return null
            }

            override fun onLoadError(
                session: GeckoSession,
                uri: String?,
                error: WebRequestError,
            ): GeckoResult<String>? {
                if (error.category == WebRequestError.ERROR_CATEGORY_SECURITY) {
                    host.onSslError()
                } else {
                    host.onLoadError(error.code)
                }
                return null
            }
        }
        session.contentDelegate = object : GeckoSession.ContentDelegate {
            override fun onCrash(session: GeckoSession) = host.onEngineStopped()
            override fun onKill(session: GeckoSession) = host.onEngineStopped()

            override fun onTitleChange(session: GeckoSession, title: String?) {
                host.onTitleChanged(title?.trim()?.takeIf { it.isNotEmpty() })
            }
        }
        session.progressDelegate = object : GeckoSession.ProgressDelegate {
            override fun onPageStart(session: GeckoSession, url: String) {
                if (url == "about:blank") return
                host.onLoadStarted()
            }

            override fun onProgressChange(session: GeckoSession, progress: Int) {
                host.onProgressChanged(progress)
            }

            override fun onPageStop(session: GeckoSession, success: Boolean) {
                if (currentUrl == "about:blank") return
                host.onLoadFinished(success)
            }
        }
        session.open(runtime)
        geckoView.setSession(session)
    }

    override fun setBackgroundColor(color: Int) {
        geckoView.setBackgroundColor(color)
    }

    override fun ensureLayoutParams() {
        val lp = geckoView.layoutParams
        if (lp == null || lp.width != ViewGroup.LayoutParams.MATCH_PARENT || lp.height != ViewGroup.LayoutParams.MATCH_PARENT) {
            geckoView.layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
        }
    }

    override fun loadInitial() {
        session.loadUri(host.initialUrl)
    }

    override fun reloadOrLoadInitial() {
        if (currentUrl != null) session.reload() else session.loadUri(host.initialUrl)
    }

    override fun canGoBack(): Boolean = canNavigateBack

    override fun goBack() {
        session.goBack()
    }

    override fun onResume() {
        session.setActive(true)
    }

    override fun onPause() {
        session.setActive(false)
    }

    override fun destroy() {
        runCatching { geckoView.releaseSession() }
        runCatching {
            session.stop()
            session.close()
        }
    }
}
