package com.winlin926.dshcarry.ui

import android.graphics.Bitmap
import android.net.Uri
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.winlin926.dshcarry.R

internal enum class SessionErrorKind { OFFLINE, SSL, PAIRING, GENERIC, ENGINE }

internal data class SessionFailure(val kind: SessionErrorKind, val message: String? = null)

/**
 * Full-bleed pixel-exact last chat frame with a subtle translucent top-nav waking pill
 * aligned with Carry's web status indicator slot, eliminating blank-white resume screens.
 */
@Composable
internal fun SessionSnapshotOverlay(
    bitmap: Bitmap,
    blockTouches: Boolean = true,
    modifier: Modifier = Modifier,
) {
    val dark = rememberAppDarkTheme()
    val imageBitmap = remember(bitmap) { bitmap.asImageBitmap() }
    val pillBg = if (dark) Color(0xE81C1D21) else Color(0xE8FFFFFF)
    val pillBorder = if (dark) Color(0x28F1F2F6) else Color(0x1A1B1D21)
    val ink = if (dark) Color(0xFFF1F2F6) else Color(0xFF1B1D21)
    val brand = if (dark) Color(0xFF6C8CFF) else Color(0xFF4B6BFB)
    val brandTrack = if (dark) Color(0x386C8CFF) else Color(0x384B6BFB)
    val shape = RoundedCornerShape(8.dp)

    Box(
        modifier = modifier
            .fillMaxSize()
            .then(
                if (blockTouches) {
                    Modifier.clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null,
                        onClick = {},
                    )
                } else {
                    Modifier
                },
            ),
    ) {
        Image(
            bitmap = imageBitmap,
            contentDescription = null,
            contentScale = ContentScale.FillBounds,
            modifier = Modifier.fillMaxSize(),
        )
        Row(
            modifier = Modifier
                .align(Alignment.TopStart)
                .padding(start = 52.dp, top = 9.dp)
                .height(30.dp)
                .clip(shape)
                .background(pillBg)
                .border(0.5.dp, pillBorder, shape)
                .padding(start = 8.dp, end = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            CircularProgressIndicator(
                modifier = Modifier.size(13.dp),
                strokeWidth = 1.6.dp,
                color = brand,
                trackColor = brandTrack,
            )
            Text(
                text = stringResource(R.string.session_snapshot_resuming),
                fontSize = 14.sp,
                fontWeight = FontWeight.Medium,
                color = ink,
                maxLines = 1,
            )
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
    onRetry: (() -> Unit)?,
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
