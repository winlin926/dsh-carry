package com.winlin926.dshcarry.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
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
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.winlin926.dshcarry.BuildConfig
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.update.AppUpdatePhase
import com.winlin926.dshcarry.update.InstallMethod
import com.winlin926.dshcarry.update.UpdateManifest
import java.util.Locale

/**
 * Modern non-blocking bottom sheet for in-app updates, matching DSH Carry's terracotta surface
 * language (pure white / #2C2C2E surfaces, #D97757 primary actions, 24dp sheet corners).
 */
@Composable
internal fun AppUpdateBottomSheet(
    phase: AppUpdatePhase,
    onDismiss: () -> Unit,
    onStartOrInstall: (UpdateManifest, InstallMethod?) -> Unit,
    onMoveToBackground: () -> Unit,
    onCancelDownload: () -> Unit,
    onSkipVersion: (UpdateManifest) -> Unit,
    onOpenReleases: () -> Unit,
) {
    val manifest = when (phase) {
        is AppUpdatePhase.Available -> phase.manifest
        is AppUpdatePhase.Downloading -> phase.manifest
        is AppUpdatePhase.Verifying -> phase.manifest
        is AppUpdatePhase.ReadyToInstall -> phase.manifest
        is AppUpdatePhase.InstallFailed -> phase.manifest
        AppUpdatePhase.Idle -> return
    }

    val dark = rememberAppDarkTheme()
    val scrim = Color.Black.copy(alpha = if (dark) 0.56f else 0.36f)
    val resources = LocalContext.current.resources
    val notesText = remember(manifest) { releaseNotesForCurrentLocale(resources, manifest).trim() }
    val dateLabel = remember(manifest.publishedAt) { extractIsoDate(manifest.publishedAt) }

    val sheetTitle = when (phase) {
        is AppUpdatePhase.Available -> stringResource(R.string.update_available_title)
        is AppUpdatePhase.Downloading -> stringResource(if (phase.waitingLabel != null) R.string.update_available_title else R.string.update_install_progress_title)
        is AppUpdatePhase.Verifying -> stringResource(R.string.update_install_verifying_title)
        is AppUpdatePhase.ReadyToInstall -> stringResource(R.string.update_ready_title)
        is AppUpdatePhase.InstallFailed -> stringResource(R.string.update_failed_title)
        AppUpdatePhase.Idle -> ""
    }

    val handleScrimDismiss: () -> Unit = {
        if (phase is AppUpdatePhase.Downloading) {
            onMoveToBackground()
        }
        onDismiss()
    }

    Box(modifier = Modifier.fillMaxSize()) {
        Box(
            modifier = Modifier
                .matchParentSize()
                .background(scrim)
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    onClick = handleScrimDismiss,
                ),
        )
        Surface(
            shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp),
            color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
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
                    .padding(start = 20.dp, end = 20.dp, top = 12.dp, bottom = 18.dp),
            ) {
                Box(
                    modifier = Modifier
                        .align(Alignment.CenterHorizontally)
                        .size(width = 36.dp, height = 4.dp)
                        .clip(RoundedCornerShape(50))
                        .background(MaterialTheme.colorScheme.outline),
                )
                Spacer(Modifier.height(16.dp))
                Text(
                    text = sheetTitle,
                    fontSize = 19.sp,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                )
                Spacer(Modifier.height(14.dp))

                // App identity header row
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = Color.White,
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                        tonalElevation = 0.dp,
                        modifier = Modifier.size(50.dp),
                    ) {
                        Box(modifier = Modifier.fillMaxSize().padding(4.dp)) {
                            Image(
                                painter = painterResource(R.drawable.ic_dsh_logo_clean),
                                contentDescription = stringResource(R.string.hostlist_logo_content_description),
                                modifier = Modifier.fillMaxSize().clip(RoundedCornerShape(10.dp)),
                            )
                        }
                    }
                    Column(modifier = Modifier.weight(1f)) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Text(
                                text = stringResource(R.string.update_sheet_version_title, manifest.versionName),
                                fontSize = 16.5.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = MaterialTheme.colorScheme.onSurface,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            if (phase is AppUpdatePhase.ReadyToInstall) {
                                Surface(
                                    shape = RoundedCornerShape(50),
                                    color = MaterialTheme.colorScheme.secondaryContainer,
                                    tonalElevation = 0.dp,
                                ) {
                                    Text(
                                        text = stringResource(R.string.update_badge_downloaded),
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = MaterialTheme.colorScheme.onSecondaryContainer,
                                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                                    )
                                }
                            }
                        }
                        Spacer(Modifier.height(3.dp))
                        val meta = buildString {
                            append(stringResource(R.string.update_sheet_current_meta, BuildConfig.VERSION_NAME))
                            append(" · ")
                            append(formatUpdateSize(manifest.size))
                            if (dateLabel != null) {
                                append(" · ")
                                append(dateLabel)
                            }
                        }
                        Text(
                            text = meta,
                            fontSize = 12.5.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            style = TextStyle(fontFeatureSettings = "tnum"),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }

                // Error banner when installation or download failed
                if (phase is AppUpdatePhase.InstallFailed) {
                    Spacer(Modifier.height(14.dp))
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = MaterialTheme.colorScheme.errorContainer,
                        tonalElevation = 0.dp,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(
                            text = phase.message,
                            fontSize = 13.5.sp,
                            lineHeight = 20.sp,
                            color = MaterialTheme.colorScheme.onErrorContainer,
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
                        )
                    }
                }

                // Release notes card (shown in Available / Downloading / Verifying / Ready states)
                if (phase !is AppUpdatePhase.InstallFailed && notesText.isNotEmpty()) {
                    Spacer(Modifier.height(16.dp))
                    Text(
                        text = stringResource(R.string.update_sheet_whats_new),
                        fontSize = 12.5.sp,
                        fontWeight = FontWeight.Medium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Spacer(Modifier.height(8.dp))
                    Surface(
                        shape = RoundedCornerShape(16.dp),
                        color = MaterialTheme.colorScheme.background,
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
                        tonalElevation = 0.dp,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .heightIn(max = 210.dp)
                                .verticalScroll(rememberScrollState())
                                .padding(horizontal = 14.dp, vertical = 12.dp),
                        ) {
                            Text(
                                text = notesText,
                                fontSize = 13.5.sp,
                                lineHeight = 21.sp,
                                color = MaterialTheme.colorScheme.onSurface,
                            )
                        }
                    }
                }

                // Download / verifying progress block
                if (phase is AppUpdatePhase.Downloading || phase is AppUpdatePhase.Verifying) {
                    Spacer(Modifier.height(16.dp))
                    if (phase is AppUpdatePhase.Downloading && phase.waitingLabel == null) {
                        val fraction = (phase.percent.coerceIn(0, 100) / 100f)
                        LinearProgressIndicator(
                            progress = { fraction },
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(6.dp)
                                .clip(RoundedCornerShape(50)),
                            color = MaterialTheme.colorScheme.primary,
                            trackColor = MaterialTheme.colorScheme.surfaceVariant,
                            strokeCap = StrokeCap.Round,
                        )
                        Spacer(Modifier.height(8.dp))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                text = "${formatUpdateSize(phase.downloadedBytes)} / ${formatUpdateSize(phase.totalBytes)}",
                                fontSize = 12.5.sp,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                style = TextStyle(fontFeatureSettings = "tnum"),
                            )
                            Text(
                                text = "${phase.percent}%",
                                fontSize = 12.5.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = MaterialTheme.colorScheme.primary,
                                style = TextStyle(fontFeatureSettings = "tnum"),
                            )
                        }
                    } else {
                        LinearProgressIndicator(
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(6.dp)
                                .clip(RoundedCornerShape(50)),
                            color = MaterialTheme.colorScheme.primary,
                            trackColor = MaterialTheme.colorScheme.surfaceVariant,
                            strokeCap = StrokeCap.Round,
                        )
                        Spacer(Modifier.height(8.dp))
                        Text(
                            text = stringResource((phase as? AppUpdatePhase.Downloading)?.waitingLabel ?: R.string.update_install_verifying_text),
                            fontSize = 12.5.sp,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }

                Spacer(Modifier.height(18.dp))

                // Dual symmetric pill-corner action buttons
                when (phase) {
                    is AppUpdatePhase.Available -> {
                        val resumePercent = if (phase.partialBytes > 0L && manifest.size > 0L) {
                            ((phase.partialBytes * 100L) / manifest.size).toInt().coerceIn(1, 99)
                        } else {
                            0
                        }
                        val primaryLabel = if (resumePercent > 0) {
                            stringResource(R.string.update_action_resume_percent, resumePercent)
                        } else {
                            stringResource(R.string.update_action_update_now)
                        }
                        SheetDualActions(
                            secondaryLabel = stringResource(R.string.update_later_action),
                            onSecondary = onDismiss,
                            primaryLabel = primaryLabel,
                            onPrimary = { onStartOrInstall(manifest, null) },
                        )
                        Spacer(Modifier.height(4.dp))
                        TextButton(
                            onClick = {
                                onSkipVersion(manifest)
                                onDismiss()
                            },
                            modifier = Modifier.align(Alignment.CenterHorizontally),
                            colors = ButtonDefaults.textButtonColors(
                                contentColor = MaterialTheme.colorScheme.onSurfaceVariant,
                            ),
                        ) {
                            Text(stringResource(R.string.update_action_skip_version), fontSize = 13.sp)
                        }
                    }

                    is AppUpdatePhase.ReadyToInstall -> {
                        SheetDualActions(
                            secondaryLabel = stringResource(R.string.update_later_action),
                            onSecondary = onDismiss,
                            primaryLabel = stringResource(R.string.update_action_install_ready),
                            onPrimary = { onStartOrInstall(manifest, null) },
                        )
                    }

                    is AppUpdatePhase.Downloading -> {
                        SheetDualActions(
                            secondaryLabel = stringResource(R.string.action_cancel),
                            onSecondary = {
                                onCancelDownload()
                                onDismiss()
                            },
                            primaryLabel = stringResource(R.string.update_action_background_download),
                            onPrimary = {
                                onMoveToBackground()
                                onDismiss()
                            },
                        )
                    }

                    is AppUpdatePhase.Verifying -> {
                        OutlinedButton(
                            onClick = onDismiss,
                            modifier = Modifier.fillMaxWidth().height(48.dp),
                            shape = RoundedCornerShape(14.dp),
                            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                            colors = ButtonDefaults.outlinedButtonColors(
                                contentColor = MaterialTheme.colorScheme.onSurface,
                            ),
                        ) {
                            Text(
                                text = stringResource(R.string.update_action_background_download),
                                fontSize = 15.sp,
                                fontWeight = FontWeight.Medium,
                            )
                        }
                    }

                    is AppUpdatePhase.InstallFailed -> {
                        val primaryLabel = if (phase.retryMethod != null) {
                            stringResource(R.string.update_install_fallback_action)
                        } else {
                            stringResource(R.string.action_retry)
                        }
                        SheetDualActions(
                            secondaryLabel = stringResource(R.string.action_close),
                            onSecondary = onDismiss,
                            primaryLabel = primaryLabel,
                            onPrimary = { onStartOrInstall(manifest, phase.retryMethod) },
                        )
                        if (phase.showBrowserFallback) {
                            Spacer(Modifier.height(4.dp))
                            TextButton(
                                onClick = {
                                    onOpenReleases()
                                    onDismiss()
                                },
                                modifier = Modifier.align(Alignment.CenterHorizontally),
                                colors = ButtonDefaults.textButtonColors(
                                    contentColor = MaterialTheme.colorScheme.onPrimaryContainer,
                                ),
                            ) {
                                Text(stringResource(R.string.update_install_browser_fallback), fontSize = 13.sp)
                            }
                        }
                    }

                    AppUpdatePhase.Idle -> Unit
                }
            }
        }
    }
}

@Composable
private fun SheetDualActions(
    secondaryLabel: String,
    onSecondary: () -> Unit,
    primaryLabel: String,
    onPrimary: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        OutlinedButton(
            onClick = onSecondary,
            modifier = Modifier.weight(1f).height(48.dp),
            shape = RoundedCornerShape(14.dp),
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
            colors = ButtonDefaults.outlinedButtonColors(
                containerColor = MaterialTheme.colorScheme.surface,
                contentColor = MaterialTheme.colorScheme.onSurface,
            ),
            contentPadding = PaddingValues(horizontal = 12.dp),
        ) {
            Text(
                text = secondaryLabel,
                fontSize = 15.sp,
                fontWeight = FontWeight.Medium,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Button(
            onClick = onPrimary,
            modifier = Modifier.weight(1f).height(48.dp),
            shape = RoundedCornerShape(14.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = MaterialTheme.colorScheme.primary,
                contentColor = MaterialTheme.colorScheme.onPrimary,
            ),
            contentPadding = PaddingValues(horizontal = 12.dp),
        ) {
            Text(
                text = primaryLabel,
                fontSize = 15.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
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
                            phase.manifest.versionName,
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
                        text = stringResource(R.string.update_banner_ready, phase.manifest.versionName),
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
                        text = stringResource(R.string.update_banner_cancelled, phase.manifest.versionName),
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

private fun extractIsoDate(publishedAt: String): String? {
    val trimmed = publishedAt.trim()
    if (trimmed.length < 10) return null
    val candidate = trimmed.substring(0, 10)
    return if (Regex("^\\d{4}-\\d{2}-\\d{2}$").matches(candidate)) candidate else null
}
