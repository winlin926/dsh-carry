package com.winlin926.dshcarry.ui

import android.app.Activity
import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.winlin926.dshcarry.BuildConfig
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.update.ApkInstallPolicy
import com.winlin926.dshcarry.update.AppUpdateManager
import com.winlin926.dshcarry.update.AppUpdatePhase
import com.winlin926.dshcarry.update.InstallMethod
import com.winlin926.dshcarry.update.UpdateManifest

/** Shared Activity host wiring for [AppUpdateBottomSheet] used by Settings and Session screens. */
@Composable
internal fun ActivityUpdateSheet(
    activity: Activity,
    phase: AppUpdatePhase,
    preferredOrigin: String?,
    onDismiss: () -> Unit,
    required: Boolean = false,
    requiredMinVersion: String? = null,
    onSwitchHost: (() -> Unit)? = null,
) {
    BackHandler {
        if (required) return@BackHandler
        if (phase is AppUpdatePhase.Downloading) AppUpdateManager.moveDownloadToBackground()
        onDismiss()
    }
    AppUpdateBottomSheet(
        phase = phase,
        onDismiss = onDismiss,
        onStartOrInstall = { manifest, method ->
            AppUpdateManager.startOrInstall(
                activity = activity,
                manifest = manifest,
                preferredOrigin = preferredOrigin,
                method = method ?: ApkInstallPolicy.preferredMethod(),
            )
        },
        onMoveToBackground = { AppUpdateManager.moveDownloadToBackground() },
        onCancelDownload = { AppUpdateManager.cancelDownload(activity) },
        onOpenReleases = { AppUpdateHelper.openExternalUrl(activity, AppUpdateHelper.RELEASES_URL) },
        required = required,
        requiredMinVersion = requiredMinVersion,
        onSwitchHost = onSwitchHost,
    )
}

/**
 * Centered-brand bottom sheet for in-app updates in DSH Carry's terracotta palette.
 * Download progress fills directly inside the full-width 60dp capsule button.
 */
@Composable
internal fun AppUpdateBottomSheet(
    phase: AppUpdatePhase,
    onDismiss: () -> Unit,
    onStartOrInstall: (UpdateManifest, InstallMethod?) -> Unit,
    onMoveToBackground: () -> Unit,
    onCancelDownload: () -> Unit,
    onOpenReleases: () -> Unit,
    required: Boolean = false,
    requiredMinVersion: String? = null,
    onSwitchHost: (() -> Unit)? = null,
) {
    val manifest = when (phase) {
        is AppUpdatePhase.Available -> phase.manifest
        is AppUpdatePhase.Downloading -> phase.manifest
        is AppUpdatePhase.Verifying -> phase.manifest
        is AppUpdatePhase.ReadyToInstall -> phase.manifest
        is AppUpdatePhase.InstallFailed -> phase.manifest
        AppUpdatePhase.Idle -> return
    }

    val colors = MaterialTheme.colorScheme
    val dark = rememberAppDarkTheme()
    val scrim = Color.Black.copy(alpha = if (dark) 0.60f else 0.42f)
    val resources = LocalContext.current.resources
    val notesText = remember(manifest) { releaseNotesForCurrentLocale(resources, manifest).trim() }

    val sheetTitle = when (phase) {
        is AppUpdatePhase.Available -> stringResource(
            if (required) R.string.update_required_title else R.string.update_available_title,
        )
        is AppUpdatePhase.Downloading -> stringResource(
            if (phase.waitingLabel != null) R.string.update_available_title else R.string.update_install_progress_title,
        )
        is AppUpdatePhase.Verifying -> stringResource(R.string.update_install_verifying_title)
        is AppUpdatePhase.ReadyToInstall -> stringResource(R.string.update_ready_title)
        is AppUpdatePhase.InstallFailed -> stringResource(R.string.update_failed_title)
        AppUpdatePhase.Idle -> ""
    }

    val handleDismiss: () -> Unit = {
        if (!required) {
            if (phase is AppUpdatePhase.Downloading) onMoveToBackground()
            onDismiss()
        }
    }

    val logoBg = if (dark) {
        Brush.verticalGradient(listOf(Color(0xFFE8EEF5), Color(0xFFDCE6F2)))
    } else {
        Brush.verticalGradient(listOf(Color(0xFFFFFFFF), Color(0xFFF2F7FE)))
    }
    val logoBorder = if (dark) {
        BorderStroke(1.dp, Color.White.copy(alpha = 0.12f))
    } else {
        BorderStroke(1.dp, Color(0xFFE3EAF3))
    }

    val requiredIntro = if (required && requiredMinVersion != null) {
        stringResource(
            R.string.update_required_message,
            displayVersion(BuildConfig.VERSION_NAME),
            displayVersion(requiredMinVersion),
        )
    } else {
        ""
    }
    val topCopy = when {
        requiredIntro.isNotEmpty() && notesText.isNotEmpty() -> "$requiredIntro\n\n$notesText"
        requiredIntro.isNotEmpty() -> requiredIntro
        else -> notesText
    }

    Box(modifier = Modifier.fillMaxSize()) {
        Box(
            modifier = Modifier
                .matchParentSize()
                .background(scrim)
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    onClick = handleDismiss,
                ),
        )
        Surface(
            shape = RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp),
            color = colors.surface,
            border = BorderStroke(1.dp, colors.outlineVariant),
            tonalElevation = 0.dp,
            shadowElevation = 18.dp,
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    onClick = {},
                ),
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .navigationBarsPadding()
                    .padding(start = 20.dp, end = 20.dp, top = 24.dp, bottom = 26.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Text(
                        text = sheetTitle,
                        modifier = Modifier.weight(1f).semantics { heading() },
                        fontSize = 19.sp,
                        lineHeight = 26.sp,
                        fontWeight = FontWeight.Bold,
                        color = colors.onSurface,
                    )
                    if (!required) {
                        IconButton(onClick = handleDismiss, modifier = Modifier.size(36.dp)) {
                            Icon(
                                imageVector = Icons.Default.Close,
                                contentDescription = stringResource(R.string.action_close),
                                modifier = Modifier.size(20.dp),
                                tint = colors.onSurfaceVariant,
                            )
                        }
                    }
                }

                if (phase is AppUpdatePhase.InstallFailed) {
                    Spacer(Modifier.height(12.dp))
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = colors.errorContainer,
                        tonalElevation = 0.dp,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(
                            text = phase.message,
                            fontSize = 13.5.sp,
                            lineHeight = 20.sp,
                            color = colors.onErrorContainer,
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
                        )
                    }
                } else if (topCopy.isNotEmpty()) {
                    val notesScroll = rememberScrollState()
                    Box(modifier = Modifier.fillMaxWidth().padding(top = 10.dp)) {
                        Text(
                            text = topCopy,
                            fontSize = 13.5.sp,
                            lineHeight = 22.sp,
                            color = colors.onSurfaceVariant,
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(max = 128.dp)
                                .verticalScroll(notesScroll)
                                .padding(bottom = 4.dp),
                        )
                        if (notesScroll.canScrollForward) {
                            Box(
                                modifier = Modifier
                                    .align(Alignment.BottomCenter)
                                    .fillMaxWidth()
                                    .height(28.dp)
                                    .background(Brush.verticalGradient(listOf(Color.Transparent, colors.surface))),
                            )
                        }
                    }
                }

                // Centered brand identity hero (84dp squircle with ~72dp optical whale)
                Column(
                    modifier = Modifier.fillMaxWidth().padding(top = 28.dp, bottom = 32.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Surface(
                        modifier = Modifier.size(84.dp),
                        shape = RoundedCornerShape(22.dp),
                        color = Color.Transparent,
                        border = logoBorder,
                        tonalElevation = 0.dp,
                    ) {
                        Box(modifier = Modifier.fillMaxSize().background(logoBg)) {
                            Image(
                                painter = painterResource(R.drawable.ic_dsh_logo_clean),
                                contentDescription = stringResource(R.string.hostlist_logo_content_description),
                                modifier = Modifier.fillMaxSize(),
                            )
                        }
                    }
                    Spacer(Modifier.height(16.dp))
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = stringResource(R.string.update_sheet_version_title, displayVersion(manifest.versionName)),
                            fontSize = 20.sp,
                            lineHeight = 26.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = colors.onSurface,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        if (phase is AppUpdatePhase.ReadyToInstall) {
                            Surface(
                                shape = CircleShape,
                                color = colors.secondaryContainer,
                                tonalElevation = 0.dp,
                            ) {
                                Text(
                                    text = stringResource(R.string.update_badge_downloaded),
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = colors.onSecondaryContainer,
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                                )
                            }
                        }
                    }
                    Spacer(Modifier.height(6.dp))
                    Text(
                        text = stringResource(R.string.update_sheet_current_meta, displayVersion(BuildConfig.VERSION_NAME)),
                        fontSize = 13.5.sp,
                        lineHeight = 19.sp,
                        color = colors.onSurfaceVariant,
                        style = TextStyle(fontFeatureSettings = "tnum"),
                    )
                }

                // Single full-width 60dp capsule button with embedded progress fill
                when (phase) {
                    is AppUpdatePhase.Available -> {
                        val resumePercent = if (phase.partialBytes > 0L && manifest.size > 0L) {
                            ((phase.partialBytes * 100L) / manifest.size).toInt().coerceIn(1, 99)
                        } else {
                            0
                        }
                        if (resumePercent > 0) {
                            UpdateCapsuleButton(
                                label = stringResource(R.string.update_action_resume_percent, resumePercent),
                                progress = resumePercent / 100f,
                                onClick = { onStartOrInstall(manifest, null) },
                            )
                        } else {
                            UpdateCapsuleButton(
                                label = stringResource(R.string.update_action_update_now),
                                onClick = { onStartOrInstall(manifest, null) },
                            )
                        }
                    }

                    is AppUpdatePhase.Downloading -> {
                        val waiting = phase.waitingLabel
                        if (waiting != null) {
                            UpdateCapsuleButton(
                                label = stringResource(waiting),
                                pulsing = true,
                                enabled = false,
                                onClick = {},
                            )
                        } else {
                            val pct = phase.percent.coerceIn(0, 100)
                            UpdateCapsuleButton(
                                label = stringResource(R.string.update_action_downloading_percent, pct),
                                progress = pct / 100f,
                                enabled = false,
                                onClick = {},
                            )
                        }
                    }

                    is AppUpdatePhase.Verifying -> {
                        UpdateCapsuleButton(
                            label = stringResource(R.string.update_install_verifying_text),
                            pulsing = true,
                            enabled = false,
                            onClick = {},
                        )
                    }

                    is AppUpdatePhase.ReadyToInstall -> {
                        UpdateCapsuleButton(
                            label = stringResource(R.string.update_action_install_ready),
                            onClick = { onStartOrInstall(manifest, null) },
                        )
                    }

                    is AppUpdatePhase.InstallFailed -> {
                        val primaryLabel = if (phase.retryMethod != null) {
                            stringResource(R.string.update_install_fallback_action)
                        } else {
                            stringResource(R.string.action_retry)
                        }
                        UpdateCapsuleButton(
                            label = primaryLabel,
                            onClick = { onStartOrInstall(manifest, phase.retryMethod) },
                        )
                    }

                    AppUpdatePhase.Idle -> Unit
                }

                // Quiet footer links shown only when a genuine secondary action exists
                val showCancel = phase is AppUpdatePhase.Downloading
                val showBrowser = phase is AppUpdatePhase.InstallFailed && phase.showBrowserFallback
                val showSwitch = required && onSwitchHost != null
                if (showCancel || showBrowser || showSwitch) {
                    Row(
                        modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterHorizontally),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        if (showCancel) {
                            TextButton(
                                onClick = {
                                    onCancelDownload()
                                    if (!required) onDismiss()
                                },
                            ) {
                                Text(
                                    text = stringResource(R.string.update_action_cancel_download),
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.Medium,
                                    color = colors.onSurfaceVariant,
                                )
                            }
                        }
                        if (showBrowser) {
                            TextButton(
                                onClick = {
                                    onOpenReleases()
                                    if (!required) onDismiss()
                                },
                            ) {
                                Text(
                                    text = stringResource(R.string.update_install_browser_fallback),
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.Medium,
                                    color = colors.onPrimaryContainer,
                                )
                            }
                        }
                        if (showSwitch) {
                            TextButton(onClick = onSwitchHost!!) {
                                Text(
                                    text = stringResource(R.string.update_switch_host_action),
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.Medium,
                                    color = colors.onSurfaceVariant,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun UpdateCapsuleButton(
    label: String,
    progress: Float? = null,
    pulsing: Boolean = false,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(60.dp)
            .clip(CircleShape)
            .background(if (progress != null) colors.primaryContainer else colors.primary)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        if (progress != null) {
            val animated by animateFloatAsState(
                targetValue = progress.coerceIn(0f, 1f),
                animationSpec = tween(durationMillis = 150, easing = LinearEasing),
                label = "update progress",
            )
            Spacer(
                modifier = Modifier.matchParentSize().drawBehind {
                    val fillW = size.width * animated
                    val left = if (layoutDirection == LayoutDirection.Rtl) size.width - fillW else 0f
                    drawRect(colors.primary, Offset(left, 0f), Size(fillW, size.height))
                },
            )
            CapsuleLabel(label, colors.onPrimaryContainer)
            Box(
                modifier = Modifier.matchParentSize().drawWithContent {
                    val fillW = size.width * animated
                    val left = if (layoutDirection == LayoutDirection.Rtl) size.width - fillW else 0f
                    clipRect(left, 0f, left + fillW, size.height) {
                        this@drawWithContent.drawContent()
                    }
                },
                contentAlignment = Alignment.Center,
            ) {
                CapsuleLabel(label, colors.onPrimary)
            }
        } else {
            if (pulsing) {
                val transition = rememberInfiniteTransition(label = "update pulse")
                val sheen by transition.animateFloat(
                    initialValue = -1f,
                    targetValue = 2f,
                    animationSpec = infiniteRepeatable(tween(durationMillis = 1450, easing = LinearEasing)),
                    label = "sheen",
                )
                Spacer(
                    modifier = Modifier.matchParentSize().drawBehind {
                        val band = size.width * 0.45f
                        val startX = sheen * size.width - band * 0.5f
                        drawRect(
                            brush = Brush.horizontalGradient(
                                colors = listOf(Color.Transparent, Color.White.copy(alpha = 0.22f), Color.Transparent),
                                startX = startX,
                                endX = startX + band,
                            ),
                        )
                    },
                )
            }
            CapsuleLabel(label, colors.onPrimary)
        }
    }
}

@Composable
private fun CapsuleLabel(text: String, color: Color) {
    Text(
        text = text,
        fontSize = 17.sp,
        fontWeight = FontWeight.SemiBold,
        color = color,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        style = TextStyle(fontFeatureSettings = "tnum"),
        modifier = Modifier.padding(horizontal = 18.dp),
    )
}

/**
 * Slim, unobtrusive banner shown at the top of the HostList while an update is downloading in the
 * background or ready to install immediately. Never blocks host interactions.
 */
@Composable
internal fun UpdateStatusBanner(
    phase: AppUpdatePhase,
    onOpenSheet: () -> Unit,
    onInstallReady: (UpdateManifest) -> Unit,
    modifier: Modifier = Modifier,
) {
    when (phase) {
        is AppUpdatePhase.Downloading -> {
            Surface(
                onClick = onOpenSheet,
                shape = RoundedCornerShape(14.dp),
                color = MaterialTheme.colorScheme.surface,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                tonalElevation = 0.dp,
                modifier = modifier.fillMaxWidth(),
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    val waiting = phase.waitingLabel
                    if (waiting != null) CircularProgressIndicator(modifier = Modifier.size(18.dp), strokeWidth = 2.2.dp)
                    else CircularProgressIndicator(
                        progress = { phase.percent.coerceIn(0, 100) / 100f },
                        modifier = Modifier.size(18.dp),
                        strokeWidth = 2.2.dp,
                        color = MaterialTheme.colorScheme.primary,
                        trackColor = MaterialTheme.colorScheme.surfaceVariant,
                    )
                    Text(
                        text = if (waiting != null) stringResource(waiting) else stringResource(
                            R.string.update_banner_downloading,
                            displayVersion(phase.manifest.versionName),
                            phase.percent,
                        ),
                        modifier = Modifier.weight(1f),
                        fontSize = 13.5.sp,
                        fontWeight = FontWeight.Medium,
                        color = MaterialTheme.colorScheme.onSurface,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        style = TextStyle(fontFeatureSettings = "tnum"),
                    )
                    Surface(
                        shape = RoundedCornerShape(50),
                        color = MaterialTheme.colorScheme.primaryContainer,
                        tonalElevation = 0.dp,
                    ) {
                        Text(
                            text = stringResource(R.string.update_banner_view),
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onPrimaryContainer,
                            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                        )
                    }
                }
            }
        }

        is AppUpdatePhase.Verifying -> {
            Surface(
                onClick = onOpenSheet,
                shape = RoundedCornerShape(14.dp),
                color = MaterialTheme.colorScheme.surface,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                tonalElevation = 0.dp,
                modifier = modifier.fillMaxWidth(),
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(18.dp),
                        strokeWidth = 2.2.dp,
                        color = MaterialTheme.colorScheme.primary,
                    )
                    Text(
                        text = stringResource(R.string.update_install_verifying_text),
                        modifier = Modifier.weight(1f),
                        fontSize = 13.5.sp,
                        fontWeight = FontWeight.Medium,
                        color = MaterialTheme.colorScheme.onSurface,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }

        is AppUpdatePhase.ReadyToInstall -> {
            Surface(
                onClick = { onInstallReady(phase.manifest) },
                shape = RoundedCornerShape(14.dp),
                color = MaterialTheme.colorScheme.surface,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                tonalElevation = 0.dp,
                modifier = modifier.fillMaxWidth(),
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Box(
                        modifier = Modifier
                            .size(8.dp)
                            .clip(CircleShape)
                            .background(MaterialTheme.colorScheme.secondary),
                    )
                    Text(
                        text = stringResource(R.string.update_banner_ready, displayVersion(phase.manifest.versionName)),
                        modifier = Modifier.weight(1f),
                        fontSize = 13.5.sp,
                        fontWeight = FontWeight.Medium,
                        color = MaterialTheme.colorScheme.onSurface,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Spacer(Modifier.width(4.dp))
                    Surface(
                        shape = RoundedCornerShape(50),
                        color = MaterialTheme.colorScheme.primary,
                        tonalElevation = 0.dp,
                    ) {
                        Text(
                            text = stringResource(R.string.update_banner_install),
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onPrimary,
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 5.dp),
                        )
                    }
                }
            }
        }

        // A cancelled download closes the sheet; keep a visible, tappable retry entry on the HostList.
        is AppUpdatePhase.Available -> if (phase.cancelled) {
            Surface(
                onClick = onOpenSheet,
                shape = RoundedCornerShape(14.dp),
                color = MaterialTheme.colorScheme.surface,
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                tonalElevation = 0.dp,
                modifier = modifier.fillMaxWidth(),
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Box(
                        modifier = Modifier
                            .size(8.dp)
                            .clip(CircleShape)
                            .background(MaterialTheme.colorScheme.primary),
                    )
                    Text(
                        text = stringResource(R.string.update_banner_cancelled, displayVersion(phase.manifest.versionName)),
                        modifier = Modifier.weight(1f),
                        fontSize = 13.5.sp,
                        fontWeight = FontWeight.Medium,
                        color = MaterialTheme.colorScheme.onSurface,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Spacer(Modifier.width(4.dp))
                    Surface(
                        shape = RoundedCornerShape(50),
                        color = MaterialTheme.colorScheme.primary,
                        tonalElevation = 0.dp,
                    ) {
                        Text(
                            text = stringResource(R.string.update_banner_retry),
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onPrimary,
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 5.dp),
                        )
                    }
                }
            }
        }

        else -> Unit
    }
}
