package com.winlin926.dshcarry.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.net.HostUrlPolicy
import java.net.URI
import java.util.Locale

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun AddDeviceSheet(
    focusAddress: Boolean,
    onDismiss: () -> Unit,
    onScan: () -> Unit,
    onOpenPairing: (HostUrlPolicy.PairingUrl) -> Unit,
    onOpenOrigin: (String) -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val glow = if (rememberAppDarkTheme()) Color(0xFF153F6B) else Color(0xFFBFE7FF)
    val focus = remember { FocusRequester() }
    val focusManager = LocalFocusManager.current
    val typing = WindowInsets.isImeVisible
    val clipboard = LocalClipboardManager.current
    // A pairing link can contain a single-use credential. Keep it out of saved instance state.
    var input by remember { mutableStateOf("") }
    var focused by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<Int?>(null) }
    var showGuide by rememberSaveable { mutableStateOf(false) }
    val submit = { error = submitManualInput(input, onOpenPairing, onOpenOrigin) }
    BackHandler {
        if (typing) focusManager.clearFocus() else onDismiss()
    }
    Column(
        Modifier.fillMaxWidth().verticalScroll(rememberScrollState(), reverseScrolling = typing)
            .padding(horizontal = 18.dp).padding(bottom = if (typing) 12.dp else 32.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        SheetHeader(stringResource(R.string.device_add), onDismiss) {
            IconButton(onClick = { showGuide = true }) {
                Icon(painterResource(R.drawable.ic_guide), stringResource(R.string.hostlist_pairing_guide),
                    Modifier.size(21.dp), tint = colors.onSurfaceVariant)
            }
        }
        if (!typing) {
            Image(
                painterResource(R.drawable.device_pairing), contentDescription = null,
                modifier = Modifier.widthIn(max = 344.dp).fillMaxWidth().aspectRatio(330f / 184)
                    .background(Brush.radialGradient(listOf(glow, Color.Transparent))),
            )
            Text(stringResource(R.string.device_scan_hint), Modifier.padding(top = 16.dp, bottom = 20.dp),
                fontSize = 14.sp, textAlign = TextAlign.Center, color = colors.onSurfaceVariant)
        }
        Button(
            onClick = onScan, modifier = Modifier.fillMaxWidth().heightIn(min = 53.dp),
            shape = RoundedCornerShape(17.dp), colors = ButtonDefaults.buttonColors(containerColor = pairingBlue, contentColor = Color.White),
        ) {
            Icon(painterResource(R.drawable.ic_qr_scan), null, Modifier.size(20.dp))
            Spacer(Modifier.width(10.dp))
            Text(stringResource(R.string.hostlist_scan_action), fontSize = 17.sp, fontWeight = FontWeight.SemiBold)
        }
        Row(Modifier.padding(top = 22.dp), verticalAlignment = Alignment.CenterVertically) {
            HorizontalDivider(Modifier.weight(1f))
            Text(stringResource(R.string.device_or), Modifier.padding(horizontal = 15.dp), fontSize = 13.sp, color = colors.onSurfaceVariant)
            HorizontalDivider(Modifier.weight(1f))
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(stringResource(R.string.hostlist_manual_entry_button), Modifier.weight(1f), fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
            TextButton(onClick = {
                clipboard.getText()?.text?.trim()?.takeIf { it.isNotEmpty() }?.let {
                    input = it
                    error = null
                }
            }) { Text(stringResource(R.string.action_paste), color = pairingAccent) }
        }
        val shape = RoundedCornerShape(17.dp)
        val outline = when {
            error != null -> colors.error
            focused -> pairingAccent
            else -> colors.outlineVariant
        }
        Row(
            Modifier.fillMaxWidth().background(colors.surfaceContainer, shape).border(1.dp, outline, shape)
                .padding(start = 15.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
            verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(9.dp),
        ) {
            Icon(painterResource(R.drawable.ic_link), null, Modifier.size(19.dp), tint = colors.onSurfaceVariant)
            BasicTextField(
                value = input, onValueChange = { input = it; error = null },
                modifier = Modifier.weight(1f).focusRequester(focus).onFocusChanged { focused = it.isFocused },
                singleLine = true, textStyle = MaterialTheme.typography.bodyLarge.copy(color = colors.onSurface),
                cursorBrush = SolidColor(pairingAccent),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go),
                keyboardActions = KeyboardActions(onGo = { submit() }),
                decorationBox = { field ->
                    Box(Modifier.heightIn(min = 48.dp), contentAlignment = Alignment.CenterStart) {
                        if (input.isEmpty()) Text(stringResource(R.string.hostlist_manual_dialog_label),
                            color = colors.onSurfaceVariant, fontSize = 15.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        field()
                    }
                },
            )
            FilledIconButton(onClick = submit, enabled = input.isNotBlank(),
                colors = IconButtonDefaults.filledIconButtonColors(containerColor = pairingBlue, contentColor = Color.White)) {
                Icon(Icons.AutoMirrored.Filled.ArrowForward, stringResource(R.string.action_connect), Modifier.size(21.dp))
            }
        }
        error?.let {
            Text(stringResource(it), Modifier.fillMaxWidth().padding(top = 8.dp), color = colors.error, fontSize = 13.sp)
        }
    }
    if (showGuide) PairingGuide(onDismiss = { showGuide = false })
    LaunchedEffect(focusAddress) { if (focusAddress) focus.requestFocus() }
}

/** Returns an error resource, or null when the input was accepted and dispatched. */
internal fun submitManualInput(
    rawInput: String,
    onOpenPairing: (HostUrlPolicy.PairingUrl) -> Unit,
    onOpenOrigin: (String) -> Unit,
): Int? {
    val raw = rawInput.trim()
    if (raw.isEmpty()) return R.string.hostlist_error_empty
    if (looksLikePairingAttempt(raw)) {
        val link = HostUrlPolicy.parsePairingUrl(raw)
            ?: return R.string.hostlist_error_invalid_pairing
        onOpenPairing(link)
        return null
    }
    val candidate = if (raw.contains("://")) raw else {
        val guessed = runCatching { URI("http://$raw") }.getOrNull()
        val useHttp = guessed?.host != null && HostUrlPolicy.isPrivateOrLoopbackHost(guessed.host) && guessed.port != 443
        if (useHttp) "http://$raw" else "https://$raw"
    }
    val origin = HostUrlPolicy.normalizeHostOrigin(candidate)
        ?: return R.string.hostlist_error_invalid_address
    onOpenOrigin(origin)
    return null
}

private fun looksLikePairingAttempt(raw: String): Boolean {
    val lower = raw.lowercase(Locale.ROOT)
    if (lower.startsWith("/pair") || lower.startsWith("#pair") || lower.startsWith("#v=")) return true
    if (lower.contains("/pair#") || lower.contains("/pair?") || lower.contains("#pair=") || lower.contains("ticket=")) return true
    return try {
        val uri = URI(raw)
        val path = uri.rawPath ?: ""
        val fragment = uri.rawFragment ?: ""
        path == "/pair" || path.endsWith("/pair") || fragment.contains("pair=") || fragment.contains("ticket=") || fragment.startsWith("v=")
    } catch (_: Exception) {
        false
    }
}
