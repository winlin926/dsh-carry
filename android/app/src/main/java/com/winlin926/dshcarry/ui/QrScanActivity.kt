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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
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
            errorMessage = "需要相机权限才能扫码 (Camera permission required)。请在系统设置中允许 DSH Carry 使用相机，或返回手动输入地址。"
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
                .setPrompt("将电脑上的配对二维码放入框内")
                .setBeepEnabled(false)
                .setOrientationLocked(false)
                .setBarcodeImageEnabled(false)
            scanLauncher.launch(options)
        } catch (e: Exception) {
            errorMessage = "无法启动扫码器 (Scanner unavailable)：${e.javaClass.simpleName}。请返回后手动输入地址。"
        }
    }

    private fun handleScanResult(raw: String) {
        // Never log the scanned value: pairing fragments contain tickets/keys.
        val link = HostUrlPolicy.parsePairingUrl(raw)
        if (link == null) {
            errorMessage = "Invalid pairing code / 配对码无效：仅支持 DSH 的 /pair 配对二维码（公网必须 HTTPS，私网可使用 HTTP），且配对码不能为空。请重新扫描。"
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
                Text("扫码连接电脑", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(10.dp))
                Text(
                    "请将电脑上「扫码配对」的二维码放入扫描框。二维码仅在离线 ZXing 扫码器内处理。",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center,
                )
            }
        }

        errorMessage?.let { message ->
            AlertDialog(
                onDismissRequest = { finish() },
                title = { Text("无法连接") },
                text = { Text(message) },
                confirmButton = {
                    TextButton(onClick = {
                        errorMessage = null
                        ensureCameraAndScan()
                    }) { Text("重新扫码") }
                },
                dismissButton = {
                    TextButton(onClick = { finish() }) { Text("返回") }
                },
            )
        }
    }
}
