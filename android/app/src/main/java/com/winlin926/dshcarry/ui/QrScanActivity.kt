package com.winlin926.dshcarry.ui

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.net.HostUrlPolicy

/** Offline ZXing QR scanner; validates pairing URLs before opening the session WebView. */
class QrScanActivity : ComponentActivity() {
    private var errorMessage by mutableStateOf<String?>(null)

    private val scanLauncher = registerForActivityResult(ScanContract()) { result ->
        val contents = result.contents
        if (contents.isNullOrBlank()) {
            if (!isFinishing) finish()
        } else {
            handleScanResult(contents)
        }
    }

    private val permissionLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) {
            launchScanner()
        } else {
            errorMessage = getString(R.string.qr_permission_required)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            DshCarryTheme {
                ScannerScreen()
            }
        }
        if (savedInstanceState == null) ensureCameraAndScan()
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
                .setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                .setPrompt(getString(R.string.qr_scan_prompt))
                .setBeepEnabled(false)
                .setOrientationLocked(false)
                .setBarcodeImageEnabled(false)
            scanLauncher.launch(options)
        } catch (e: Exception) {
            errorMessage = getString(R.string.qr_scanner_unavailable, e.javaClass.simpleName)
        }
    }

    private fun handleScanResult(raw: String) {
        // Never log the scanned value: pairing fragments contain tickets/keys.
        val link = HostUrlPolicy.parsePairingUrl(raw)
        if (link == null) {
            errorMessage = getString(R.string.qr_invalid_pairing_code)
            return
        }
        startActivity(
            Intent(this, SessionWebViewActivity::class.java)
                .putExtra(SessionWebViewActivity.EXTRA_PAIRING_URL, link.url),
        )
        finish()
    }

    @Composable
    private fun ScannerScreen() {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(MaterialTheme.colorScheme.background)
                .systemBarsPadding()
                .imePadding(),
            contentAlignment = Alignment.Center,
        ) {
            Column(
                modifier = Modifier.padding(32.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                Text(stringResource(R.string.scan_connect_computer), style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(10.dp))
                Text(
                    stringResource(R.string.qr_screen_description),
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center,
                )
            }
        }

        errorMessage?.let { message ->
            AlertDialog(
                onDismissRequest = { finish() },
                containerColor = MaterialTheme.colorScheme.surface,
                tonalElevation = 0.dp,
                title = { Text(stringResource(R.string.qr_error_title)) },
                text = { Text(message) },
                confirmButton = {
                    TextButton(onClick = {
                        errorMessage = null
                        ensureCameraAndScan()
                    }) { Text(stringResource(R.string.qr_scan_again)) }
                },
                dismissButton = {
                    TextButton(onClick = { finish() }) { Text(stringResource(R.string.action_back)) }
                },
            )
        }
    }
}
