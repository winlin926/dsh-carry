package com.winlin926.dshcarry.ui

import android.net.Uri
import androidx.compose.foundation.BorderStroke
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.winlin926.dshcarry.R

internal enum class SessionErrorKind { OFFLINE, SSL, PAIRING, GENERIC, ENGINE }

internal data class SessionFailure(val kind: SessionErrorKind, val message: String? = null)

@Composable
internal fun SessionResumeOverlay(computer: String?, verified: PageStateSnapshot?) {
    val colors = MaterialTheme.colorScheme
    Surface(modifier = Modifier.fillMaxSize()) {
        Column(Modifier.padding(horizontal = 20.dp, vertical = 16.dp)) {
            computer?.let {
                Text(it, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Row(
                modifier = Modifier.weight(1f).align(Alignment.CenterHorizontally),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                val status = when {
                    computer == null -> R.string.session_reconnecting
                    verified?.atBottom == false -> R.string.session_resume_reading
                    else -> R.string.session_resume_conversation
                }
                Text(stringResource(status), style = MaterialTheme.typography.bodyMedium, color = colors.onSurfaceVariant)
            }
            val draft = verified?.draftText.orEmpty()
            if (draft.isNotBlank()) {
                Column(
                    modifier = Modifier.fillMaxWidth()
                        .background(colors.surfaceVariant, RoundedCornerShape(18.dp)).padding(16.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Text(stringResource(R.string.session_saved_draft), style = MaterialTheme.typography.labelMedium, color = colors.primary)
                    Text(draft.take(512), style = MaterialTheme.typography.bodyMedium, maxLines = 3, overflow = TextOverflow.Ellipsis)
                }
            }
        }
    }
}

@Composable
internal fun SessionActionBanner(
    title: String,
    actionLabel: String?,
    onAction: (() -> Unit)? = null,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surface,
        tonalElevation = 2.dp,
        shadowElevation = 4.dp,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
    ) {
        Row(
            modifier = Modifier.padding(start = 14.dp, end = 6.dp, top = 8.dp, bottom = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                text = title,
                modifier = Modifier.weight(1f),
                fontSize = 13.sp,
                lineHeight = 18.sp,
                fontWeight = FontWeight.Medium,
                color = MaterialTheme.colorScheme.onSurface,
            )
            if (actionLabel != null && onAction != null) {
                TextButton(
                    onClick = onAction,
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                ) {
                    Text(
                        text = actionLabel,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            }
            TextButton(
                onClick = onDismiss,
                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 4.dp),
            ) {
                Text(
                    text = stringResource(R.string.update_later_action),
                    fontSize = 13.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

@Composable
internal fun SessionUpdateBanner(
    versionName: String,
    hostTriggered: Boolean = false,
    chinese: Boolean,
    onUpdate: () -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val label = when {
        hostTriggered && chinese -> "电脑插件已升级 · v$versionName"
        hostTriggered -> "Host updated · v$versionName"
        chinese -> "发现新版本 v$versionName"
        else -> "Update v$versionName available"
    }
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = RoundedCornerShape(14.dp),
        color = MaterialTheme.colorScheme.surface,
        tonalElevation = 2.dp,
        shadowElevation = 4.dp,
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
    ) {
        Row(
            modifier = Modifier.padding(start = 14.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                text = label,
                modifier = Modifier.weight(1f),
                fontSize = 13.sp,
                fontWeight = FontWeight.Medium,
                color = MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            TextButton(
                onClick = onUpdate,
                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
            ) {
                Text(
                    text = if (chinese) "去更新" else "Update",
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
            TextButton(
                onClick = onDismiss,
                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 4.dp),
            ) {
                Text(
                    text = stringResource(R.string.update_later_action),
                    fontSize = 13.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

internal enum class ErrorOverlayTone { ERROR, WARN }

/** Shared upgraded error card used by both the session container and the isolated preview activity. */
@Composable
internal fun ErrorOverlay(
    message: String,
    onRetry: (() -> Unit)?,
    onBack: () -> Unit,
    title: String? = null,
    retryLabel: String? = null,
    backLabel: String? = null,
    iconRes: Int? = null,
    tone: ErrorOverlayTone = ErrorOverlayTone.ERROR,
    origin: String? = null,
) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = {},
            ),
        contentAlignment = Alignment.Center,
    ) {
        Surface(
            shape = RoundedCornerShape(20.dp),
            color = MaterialTheme.colorScheme.surface,
            tonalElevation = 0.dp,
            shadowElevation = 0.dp,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
            modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp),
        ) {
            Column(
                modifier = Modifier.fillMaxWidth().padding(start = 22.dp, end = 22.dp, top = 26.dp, bottom = 20.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                if (iconRes != null) {
                    val warn = tone == ErrorOverlayTone.WARN
                    Box(
                        modifier = Modifier
                            .size(48.dp)
                            .background(
                                if (warn) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.errorContainer,
                                RoundedCornerShape(14.dp),
                            ),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            painter = painterResource(iconRes),
                            contentDescription = null,
                            tint = if (warn) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.error,
                            modifier = Modifier.size(24.dp),
                        )
                    }
                    Spacer(Modifier.height(14.dp))
                }
                Text(
                    title ?: stringResource(R.string.session_error_title),
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onSurface,
                    textAlign = TextAlign.Center,
                )
                Spacer(Modifier.height(8.dp))
                Text(
                    message,
                    fontSize = 13.5.sp,
                    lineHeight = 21.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center,
                )
                Spacer(Modifier.height(12.dp))
                if (!origin.isNullOrBlank()) {
                    Text(
                        origin,
                        modifier = Modifier
                            .padding(bottom = 18.dp)
                            .background(MaterialTheme.colorScheme.surfaceVariant, RoundedCornerShape(8.dp))
                            .padding(horizontal = 10.dp, vertical = 4.dp),
                        fontSize = 12.sp,
                        fontFamily = FontFamily.Monospace,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                    )
                }
                if (onRetry != null) {
                    Button(
                        onClick = onRetry,
                        modifier = Modifier.fillMaxWidth().height(46.dp),
                        shape = RoundedCornerShape(12.dp),
                        colors = ButtonDefaults.buttonColors(
                            containerColor = MaterialTheme.colorScheme.primary,
                            contentColor = MaterialTheme.colorScheme.onPrimary,
                        ),
                        contentPadding = PaddingValues(horizontal = 16.dp),
                    ) {
                        Text(retryLabel ?: stringResource(R.string.session_action_reload), fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold)
                    }
                    Spacer(Modifier.height(2.dp))
                }
                TextButton(
                    onClick = onBack,
                    modifier = Modifier.fillMaxWidth().height(44.dp),
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurfaceVariant),
                ) {
                    Text(backLabel ?: stringResource(R.string.session_action_back_to_hosts), fontSize = 14.sp, fontWeight = FontWeight.Medium)
                }
            }
        }
    }
}

@Composable
internal fun SessionFailureOverlay(
    failure: SessionFailure,
    expectedOrigin: String,
    onRetry: () -> Unit,
    onBack: () -> Unit,
) {
    when (failure.kind) {
        SessionErrorKind.ENGINE -> ErrorOverlay(
            title = stringResource(R.string.session_error_title),
            message = stringResource(R.string.session_engine_error),
            onRetry = onRetry,
            onBack = onBack,
        )
        SessionErrorKind.OFFLINE -> ErrorOverlay(
            title = stringResource(R.string.session_error_offline_title),
            message = failure.message ?: stringResource(R.string.session_error_offline_message),
            origin = Uri.parse(expectedOrigin).authority ?: expectedOrigin,
            iconRes = R.drawable.ic_wifi_off,
            onRetry = onRetry,
            onBack = onBack,
        )
        SessionErrorKind.SSL -> ErrorOverlay(
            title = stringResource(R.string.session_error_ssl_title),
            message = stringResource(R.string.session_error_ssl_message),
            origin = expectedOrigin,
            iconRes = R.drawable.ic_shield_alert,
            tone = ErrorOverlayTone.WARN,
            onRetry = onRetry,
            onBack = onBack,
        )
        SessionErrorKind.PAIRING -> ErrorOverlay(
            title = stringResource(R.string.session_error_pairing_title),
            message = stringResource(R.string.session_error_pairing_message),
            iconRes = R.drawable.ic_link_off,
            tone = ErrorOverlayTone.WARN,
            onRetry = null,
            onBack = onBack,
        )
        SessionErrorKind.GENERIC -> ErrorOverlay(
            title = stringResource(R.string.session_error_title),
            message = failure.message ?: stringResource(R.string.session_error_unable_to_open),
            iconRes = R.drawable.ic_link_off,
            tone = ErrorOverlayTone.WARN,
            onRetry = null,
            onBack = onBack,
        )
    }
}
