package com.winlin926.dshcarry.ui

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.net.HostUrlPolicy

private enum class QrModalKind { PERMISSION, INVALID, UNAVAILABLE }

/** Offline ZXing QR scanner; validates pairing URLs before opening the session container. */
class QrScanActivity : ComponentActivity() {
    private var modalKind by mutableStateOf<QrModalKind?>(null)

    private val scanLauncher = registerForActivityResult(ScanContract()) { result ->
        if (result.originalIntent?.getBooleanExtra(EXTRA_OPEN_MANUAL, false) == true) {
            returnManualInput()
            return@registerForActivityResult
        }
        val contents = result.contents
        if (contents.isNullOrBlank()) {
            if (!isFinishing) finish()
        } else {
            handleScanResult(contents)
        }
    }

    private val permissionLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) {
            modalKind = null
            launchScanner()
        } else {
            modalKind = QrModalKind.PERMISSION
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        controller.isAppearanceLightStatusBars = false
        controller.isAppearanceLightNavigationBars = false
        setContent {
            DshCarryTheme {
                ScannerBackdrop(
                    modalKind = modalKind,
                    onBack = { finish() },
                    onManual = { returnManualInput() },
                    onPrimary = {
                        when (modalKind) {
                            QrModalKind.PERMISSION -> openAppSettings()
                            QrModalKind.INVALID, QrModalKind.UNAVAILABLE -> {
                                modalKind = null
                                ensureCameraAndScan()
                            }
                            null -> Unit
                        }
                    },
                    onDismiss = {
                        if (modalKind == QrModalKind.INVALID) {
                            modalKind = null
                            ensureCameraAndScan()
                        } else {
                            finish()
                        }
                    },
                )
            }
        }
        if (savedInstanceState == null) ensureCameraAndScan()
    }

    override fun onResume() {
        super.onResume()
        if (modalKind == QrModalKind.PERMISSION &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
        ) {
            modalKind = null
            launchScanner()
        }
    }

    private fun ensureCameraAndScan() {
        if (isFinishing || isDestroyed) return
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            launchScanner()
        } else {
            permissionLauncher.launch(Manifest.permission.CAMERA)
        }
    }

    private fun launchScanner() {
        if (isFinishing || isDestroyed) return
        try {
            val options = ScanOptions()
                .setCaptureActivity(DshCaptureActivity::class.java)
                .setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                .setPrompt(getString(R.string.qr_scan_prompt))
                .setBeepEnabled(false)
                .setOrientationLocked(false)
                .setBarcodeImageEnabled(false)
            scanLauncher.launch(options)
        } catch (_: Exception) {
            modalKind = QrModalKind.UNAVAILABLE
        }
    }

    private fun handleScanResult(raw: String) {
        // Never log the scanned value: pairing fragments contain tickets/keys.
        val link = HostUrlPolicy.parsePairingUrl(raw)
        if (link == null) {
            modalKind = QrModalKind.INVALID
            return
        }
        startActivity(
            Intent(this, SessionWebViewActivity::class.java)
                .putExtra(SessionWebViewActivity.EXTRA_PAIRING_URL, link.url),
        )
        finish()
    }

    private fun returnManualInput() {
        setResult(RESULT_OK, Intent().putExtra(EXTRA_OPEN_MANUAL, true))
        finish()
    }

    private fun openAppSettings() {
        try {
            startActivity(
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")),
            )
        } catch (_: ActivityNotFoundException) {
            try {
                startActivity(Intent(Settings.ACTION_SETTINGS))
            } catch (_: Exception) {
                // Keep the permission card visible when no settings activity can handle the intent.
            }
        } catch (_: Exception) {
            // Keep the permission card visible.
        }
    }

    companion object {
        const val EXTRA_OPEN_MANUAL = "open_manual_input"
    }
}

@Composable
private fun ScannerBackdrop(
    modalKind: QrModalKind?,
    onBack: () -> Unit,
    onManual: () -> Unit,
    onPrimary: () -> Unit,
    onDismiss: () -> Unit,
) {
    val transition = rememberInfiniteTransition(label = "qr-scan")
    val animatedPhase by transition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(2400, easing = LinearEasing), RepeatMode.Restart),
        label = "qr-scan-phase",
    )
    val phase = if (modalKind == null) animatedPhase else 0.35f
    BoxWithConstraints(
        modifier = Modifier
            .fillMaxSize()
            .background(Brush.linearGradient(listOf(Color(0xFF161A22), Color(0xFF0E1015), Color(0xFF191618)))),
    ) {
        val finderSize = 236.dp
        val centerY = maxHeight * 0.40f
        Surface(
            onClick = onBack,
            shape = CircleShape,
            color = Color(0x1FFFFFFF),
            border = BorderStroke(1.dp, Color(0x24FFFFFF)),
            tonalElevation = 0.dp,
            modifier = Modifier
                .align(Alignment.TopStart)
                .statusBarsPadding()
                .padding(start = 18.dp, top = 12.dp)
                .size(40.dp),
        ) {
            Box(contentAlignment = Alignment.Center) {
                Icon(
                    painter = painterResource(R.drawable.ic_arrow_back),
                    contentDescription = stringResource(R.string.action_back),
                    tint = Color.White,
                    modifier = Modifier.size(20.dp),
                )
            }
        }

        ScanFinder(
            phase = phase,
            modifier = Modifier
                .align(Alignment.TopCenter)
                .offset(y = centerY - finderSize / 2)
                .size(finderSize),
        )

        Text(
            stringResource(R.string.qr_scanning_hint),
            modifier = Modifier.align(Alignment.TopCenter).offset(y = centerY + 142.dp),
            fontSize = 14.sp,
            fontWeight = FontWeight.Medium,
            letterSpacing = 0.3.sp,
            color = Color(0xE0FFFFFF),
        )

        Surface(
            onClick = onManual,
            shape = RoundedCornerShape(50),
            color = Color(0x1FFFFFFF),
            border = BorderStroke(1.dp, Color(0x29FFFFFF)),
            tonalElevation = 0.dp,
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .navigationBarsPadding()
                .padding(bottom = 34.dp),
        ) {
            Row(
                modifier = Modifier.padding(horizontal = 22.dp, vertical = 11.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(
                    painter = painterResource(R.drawable.ic_link),
                    contentDescription = null,
                    tint = Color.White,
                    modifier = Modifier.size(16.dp),
                )
                Spacer(Modifier.width(8.dp))
                Text(
                    stringResource(R.string.qr_manual_input),
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Medium,
                    color = Color.White,
                )
            }
        }

        if (modalKind != null) {
            QrModal(
                kind = modalKind,
                onPrimary = onPrimary,
                onManual = onManual,
                onDismiss = onDismiss,
            )
        }
    }
}

@Composable
private fun ScanFinder(phase: Float, modifier: Modifier = Modifier) {
    val accent = Color(0xFFD97757)
    val lineColor = Color(0xFFF09375)
    Canvas(modifier = modifier.clip(RoundedCornerShape(26.dp))) {
        val stroke = 3.5.dp.toPx()
        val r = 22.dp.toPx()
        val length = 30.dp.toPx()
        val corner = Stroke(width = stroke)
        drawArc(accent, 180f, 90f, false, Offset(0f, 0f), Size(r * 2, r * 2), style = corner)
        drawLine(accent, Offset(r, 0f), Offset(length, 0f), stroke)
        drawLine(accent, Offset(0f, r), Offset(0f, length), stroke)
        drawArc(accent, 270f, 90f, false, Offset(size.width - r * 2, 0f), Size(r * 2, r * 2), style = corner)
        drawLine(accent, Offset(size.width - r, 0f), Offset(size.width - length, 0f), stroke)
        drawLine(accent, Offset(size.width, r), Offset(size.width, length), stroke)
        drawArc(accent, 0f, 90f, false, Offset(size.width - r * 2, size.height - r * 2), Size(r * 2, r * 2), style = corner)
        drawLine(accent, Offset(size.width, size.height - r), Offset(size.width, size.height - length), stroke)
        drawLine(accent, Offset(size.width - r, size.height), Offset(size.width - length, size.height), stroke)
        drawArc(accent, 90f, 90f, false, Offset(0f, size.height - r * 2), Size(r * 2, r * 2), style = corner)
        drawLine(accent, Offset(r, size.height), Offset(length, size.height), stroke)
        drawLine(accent, Offset(0f, size.height - r), Offset(0f, size.height - length), stroke)

        val waveHeight = 44.dp.toPx()
        val startTop = 8.dp.toPx()
        val endTop = size.height - waveHeight - 10.dp.toPx()
        val top = startTop + (endTop - startTop) * phase
        val waveAlpha = when {
            phase < 0.15f -> 0.2f + 0.8f * (phase / 0.15f)
            phase < 0.85f -> 1f
            else -> 1f - 0.85f * ((phase - 0.85f) / 0.15f)
        }.coerceIn(0f, 1f)
        val inset = 12.dp.toPx()
        val bottom = top + waveHeight
        drawRect(
            brush = Brush.verticalGradient(
                colors = listOf(
                    Color.Transparent,
                    accent.copy(alpha = 0.22f * waveAlpha),
                    accent.copy(alpha = 0.85f * waveAlpha),
                ),
                startY = top,
                endY = bottom,
            ),
            topLeft = Offset(inset, top),
            size = Size(size.width - inset * 2, waveHeight),
        )
        drawLine(
            color = lineColor.copy(alpha = waveAlpha),
            start = Offset(inset, bottom),
            end = Offset(size.width - inset, bottom),
            strokeWidth = 2.dp.toPx(),
        )
    }
}

@Composable
private fun QrModal(
    kind: QrModalKind,
    onPrimary: () -> Unit,
    onManual: () -> Unit,
    onDismiss: () -> Unit,
) {
    val warn = kind != QrModalKind.INVALID
    val icon = when (kind) {
        QrModalKind.PERMISSION -> R.drawable.ic_camera_off
        QrModalKind.INVALID -> R.drawable.ic_qr_invalid
        QrModalKind.UNAVAILABLE -> R.drawable.ic_camera_off
    }
    val title = when (kind) {
        QrModalKind.PERMISSION -> stringResource(R.string.qr_permission_title)
        QrModalKind.INVALID -> stringResource(R.string.qr_invalid_title)
        QrModalKind.UNAVAILABLE -> stringResource(R.string.qr_scanner_unavailable_title)
    }
    val message = when (kind) {
        QrModalKind.PERMISSION -> stringResource(R.string.qr_permission_message)
        QrModalKind.INVALID -> stringResource(R.string.qr_invalid_message)
        QrModalKind.UNAVAILABLE -> stringResource(R.string.qr_scanner_unavailable)
    }
    val primary = when (kind) {
        QrModalKind.PERMISSION -> stringResource(R.string.qr_permission_primary)
        QrModalKind.INVALID -> stringResource(R.string.qr_continue_scan)
        QrModalKind.UNAVAILABLE -> stringResource(R.string.qr_scan_again)
    }
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xB8080A0E))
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
            modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp),
        ) {
            Column(
                modifier = Modifier.fillMaxWidth().padding(start = 22.dp, end = 22.dp, top = 26.dp, bottom = 20.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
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
                        painter = painterResource(icon),
                        contentDescription = null,
                        tint = if (warn) MaterialTheme.colorScheme.onPrimaryContainer else MaterialTheme.colorScheme.error,
                        modifier = Modifier.size(24.dp),
                    )
                }
                Spacer(Modifier.height(14.dp))
                Text(
                    title,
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
                Button(
                    onClick = onPrimary,
                    modifier = Modifier.fillMaxWidth().height(46.dp),
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = MaterialTheme.colorScheme.primary,
                        contentColor = MaterialTheme.colorScheme.onPrimary,
                    ),
                ) {
                    Text(primary, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold)
                }
                TextButton(
                    onClick = onManual,
                    modifier = Modifier.fillMaxWidth().height(44.dp),
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.primary),
                ) {
                    Text(stringResource(R.string.hostlist_manual_entry_button), fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                }
                TextButton(
                    onClick = onDismiss,
                    modifier = Modifier.fillMaxWidth().height(44.dp),
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurfaceVariant),
                ) {
                    Text(stringResource(R.string.action_back), fontSize = 14.sp, fontWeight = FontWeight.Medium)
                }
            }
        }
    }
}
