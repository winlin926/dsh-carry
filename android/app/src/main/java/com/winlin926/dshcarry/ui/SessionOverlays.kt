package com.winlin926.dshcarry.ui

import android.graphics.Bitmap
import android.net.Uri
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.winlin926.dshcarry.R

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

@Composable
internal fun SessionFailureOverlay(
    failure: SessionFailure,
    expectedOrigin: String,
    onRetry: () -> Unit,
    onBack: () -> Unit,
) {
    val back = stringResource(R.string.session_action_back_to_hosts)
    val retry = failure.retry
    val origin = when (failure) {
        SessionFailure.OFFLINE, SessionFailure.ROUTE -> Uri.parse(expectedOrigin).authority
        SessionFailure.SSL -> expectedOrigin
        else -> null
    }
    StatusOverlay(
        title = stringResource(failure.title),
        message = failure.detail?.let { stringResource(it) },
        origin = origin,
        actionLabel = if (retry != null) stringResource(retry) else back,
        onAction = if (retry != null) onRetry else onBack,
    ) {
        if (retry != null) {
            IconButton(
                onClick = onBack,
                colors = IconButtonDefaults.iconButtonColors(
                    containerColor = deviceAccent.copy(alpha = .08f),
                    contentColor = deviceAccent,
                ),
            ) {
                Icon(
                    painterResource(R.drawable.ic_chevron_right),
                    contentDescription = back,
                    modifier = Modifier.size(24.dp).rotate(180f),
                )
            }
        }
    }
}

@Composable
internal fun RequiredUpdateOverlay(current: String, minimum: String, onUpdate: () -> Unit, onSwitch: () -> Unit) {
    val blue = deviceAccent
    val clay = carryAccent
    val versions = buildAnnotatedString {
        append(stringResource(R.string.update_installed, displayVersion(current)))
        withStyle(SpanStyle(color = clay)) { append("  →  ") }
        withStyle(SpanStyle(color = blue, fontWeight = FontWeight.SemiBold)) {
            append(stringResource(R.string.update_minimum, displayVersion(minimum)))
        }
    }
    StatusOverlay(
        title = stringResource(R.string.update_required_title),
        actionLabel = stringResource(R.string.update_required_action),
        onAction = onUpdate,
        versions = versions,
    ) {
        TextButton(
            onClick = onSwitch,
            colors = ButtonDefaults.textButtonColors(containerColor = blue.copy(alpha = .08f), contentColor = blue),
        ) {
            Icon(painterResource(R.drawable.ic_chevron_right), null, Modifier.size(18.dp).rotate(180f))
            Text(stringResource(R.string.update_switch_host_action), Modifier.padding(end = 6.dp))
        }
    }
}

/** Also used inside the file preview, which supplies its own back navigation. */
@Composable
internal fun StatusOverlay(
    title: String,
    actionLabel: String,
    onAction: () -> Unit,
    message: String? = null,
    origin: String? = null,
    versions: AnnotatedString? = null,
    navigation: @Composable () -> Unit = {},
) {
    val dark = rememberAppDarkTheme()
    val blue = deviceAccent
    val muted = MaterialTheme.colorScheme.onSurfaceVariant
    val clay = if (dark) carryAccent else MaterialTheme.colorScheme.primary
    val enter = remember(title) { Animatable(0f) }
    LaunchedEffect(enter) { enter.animateTo(1f, tween(300)) }

    // An opaque surface blocks touches to the workspace throughout the content transition.
    Surface(modifier = Modifier.fillMaxSize(), color = pageBackground(dark)) {
        BoxWithConstraints(contentAlignment = Alignment.TopCenter) {
            Column(
                Modifier.widthIn(max = 432.dp).fillMaxWidth().verticalScroll(rememberScrollState()).heightIn(min = maxHeight)
                    .padding(horizontal = 18.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.SpaceBetween,
            ) {
                Box(Modifier.heightIn(min = 48.dp)) { navigation() }
                Column(
                    Modifier.fillMaxWidth().padding(start = 9.dp, end = 9.dp, top = 20.dp, bottom = 64.dp)
                        .graphicsLayer {
                            alpha = enter.value
                            translationY = 9.dp.toPx() * (1f - enter.value)
                        },
                    verticalArrangement = Arrangement.spacedBy(10.dp, Alignment.CenterVertically),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    if (origin == null && versions == null) {
                        Row(Modifier.padding(bottom = 10.dp), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                            Spacer(Modifier.size(22.dp, 5.dp).background(blue, CircleShape))
                            Spacer(Modifier.size(6.dp).background(clay, CircleShape))
                        }
                    }
                    Text(
                        title, Modifier.semantics { heading() },
                        fontSize = 27.sp, lineHeight = 34.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center,
                    )
                    if (origin != null) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Spacer(Modifier.size(7.dp).background(clay, CircleShape))
                            Text(origin, color = muted, fontSize = 16.sp, textAlign = TextAlign.Center)
                        }
                    }
                    if (message != null) Text(message, color = muted, fontSize = 16.sp, lineHeight = 24.sp, textAlign = TextAlign.Center)
                    if (versions != null) Text(versions, color = muted, fontSize = 15.sp, textAlign = TextAlign.Center)
                }
                val interactions = remember { MutableInteractionSource() }
                val pressed by interactions.collectIsPressedAsState()
                val scale by animateFloatAsState(if (pressed) .97f else 1f, label = "status-action")
                Button(
                    onClick = onAction,
                    modifier = Modifier.padding(horizontal = 9.dp, vertical = 12.dp).fillMaxWidth().heightIn(min = 52.dp).scale(scale),
                    colors = ButtonDefaults.buttonColors(containerColor = blue, contentColor = if (dark) Color(0xFF06233D) else Color.White),
                    interactionSource = interactions,
                    shape = CircleShape,
                ) {
                    Text(actionLabel, fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
                }
            }
        }
    }
}
