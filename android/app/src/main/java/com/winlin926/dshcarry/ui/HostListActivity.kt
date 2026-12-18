package com.winlin926.dshcarry.ui

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.winlin926.dshcarry.BuildConfig
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.data.HostStore
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.net.HostUrlPolicy
import java.net.URI
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class HostListActivity : ComponentActivity() {
    private lateinit var store: HostStore
    private var hosts by mutableStateOf<List<HostRecord>>(emptyList())

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        store = HostStore(applicationContext)
        hosts = store.getAll()
        setContent {
            DshCarryTheme {
                HostListScreen(
                    hosts = hosts,
                    versionName = BuildConfig.VERSION_NAME,
                    onScan = { startActivity(Intent(this@HostListActivity, QrScanActivity::class.java)) },
                    onOpenHost = { host -> openOrigin(host.origin) },
                    onRename = { id, name ->
                        val ok = store.rename(id, name)
                        if (ok) refresh()
                        ok
                    },
                    onDelete = { id ->
                        val ok = store.delete(id)
                        refresh()
                        ok
                    },
                    onOpenOrigin = { origin -> openOrigin(origin) },
                    onOpenPairing = { url ->
                        startActivity(
                            Intent(this@HostListActivity, SessionWebViewActivity::class.java)
                                .putExtra(SessionWebViewActivity.EXTRA_PAIRING_URL, url),
                        )
                    },
                    onCheckUpdates = { openUpdates() },
                )
            }
        }
    }

    override fun onResume() {
        super.onResume()
        if (::store.isInitialized) refresh()
    }

    private fun refresh() {
        hosts = store.getAll()
    }

    private fun openOrigin(origin: String) {
        val normalized = HostUrlPolicy.normalizeHostOrigin(origin) ?: return
        val host = Uri.parse(normalized).host ?: normalized
        val defaultKind = if (HostUrlPolicy.isPrivateOrLoopbackHost(host)) HostRecord.KIND_LAN else HostRecord.KIND_GATEWAY
        store.upsertOrigin(normalized, defaultName = host, defaultKind = defaultKind)
        refresh()
        startActivity(
            Intent(this, SessionWebViewActivity::class.java)
                .putExtra(SessionWebViewActivity.EXTRA_ORIGIN, normalized),
        )
    }

    private fun openUpdates() {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(RELEASES_URL)))
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, "未找到浏览器 (No browser found)", Toast.LENGTH_SHORT).show()
        }
    }

    companion object {
        private const val RELEASES_URL = "https://github.com/winlin926/dsh-carry/releases"
    }
}

@Composable
private fun HostListScreen(
    hosts: List<HostRecord>,
    versionName: String,
    onScan: () -> Unit,
    onOpenHost: (HostRecord) -> Unit,
    onRename: (String, String) -> Boolean,
    onDelete: (String) -> Boolean,
    onOpenOrigin: (String) -> Unit,
    onOpenPairing: (String) -> Unit,
    onCheckUpdates: () -> Unit,
) {
    var showManual by rememberSaveable { mutableStateOf(false) }
    var renameTarget by remember { mutableStateOf<HostRecord?>(null) }
    var deleteTarget by remember { mutableStateOf<HostRecord?>(null) }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .systemBarsPadding(),
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            if (hosts.isEmpty()) {
                EmptyContent(
                    modifier = Modifier.weight(1f),
                    onScan = onScan,
                    onManual = { showManual = true },
                )
            } else {
                HostListContent(
                    modifier = Modifier.weight(1f),
                    hosts = hosts,
                    onScan = onScan,
                    onManual = { showManual = true },
                    onOpenHost = onOpenHost,
                    onRename = { renameTarget = it },
                    onDelete = { deleteTarget = it },
                )
            }
            Footer(versionName = versionName, onCheckUpdates = onCheckUpdates)
        }
    }

    if (showManual) {
        ManualEntryDialog(
            onDismiss = { showManual = false },
            onOpenPairing = { url ->
                showManual = false
                onOpenPairing(url)
            },
            onOpenOrigin = { origin ->
                showManual = false
                onOpenOrigin(origin)
            },
        )
    }

    renameTarget?.let { host ->
        RenameDialog(
            host = host,
            onDismiss = { renameTarget = null },
            onConfirm = { newName -> onRename(host.id, newName).also { ok -> if (ok) renameTarget = null } },
        )
    }

    deleteTarget?.let { host ->
        DeleteDialog(
            host = host,
            onDismiss = { deleteTarget = null },
            onConfirm = {
                onDelete(host.id)
                deleteTarget = null
            },
        )
    }
}

@Composable
private fun EmptyContent(modifier: Modifier = Modifier, onScan: () -> Unit, onManual: () -> Unit) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 28.dp, vertical = 24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Image(
            painter = painterResource(R.drawable.ic_dsh_logo),
            contentDescription = "DSH Logo",
            modifier = Modifier
                .size(104.dp)
                .clip(RoundedCornerShape(26.dp)),
        )
        Spacer(Modifier.height(14.dp))
        Text("DSH Carry", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        Spacer(Modifier.height(6.dp))
        Text(
            "把电脑上的 DeepSeek Harness 带到手机",
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(24.dp))
        Surface(
            shape = RoundedCornerShape(20.dp),
            color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
            tonalElevation = 0.dp,
            shadowElevation = 1.dp,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(
                modifier = Modifier.padding(horizontal = 18.dp, vertical = 18.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                GuideStep("1", "在电脑上打开 DSH Carry，进入「连接与设备」")
                GuideStep("2", "点击「扫码配对」，用手机扫描二维码")
                GuideStep("3", "配对完成后，手机会自动进入你的会话")
            }
        }
        Spacer(Modifier.height(28.dp))
        Button(
            onClick = onScan,
            modifier = Modifier.fillMaxWidth().height(52.dp),
            shape = RoundedCornerShape(14.dp),
        ) {
            Text("扫码连接电脑", fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
        }
        Spacer(Modifier.height(10.dp))
        OutlinedButton(
            onClick = onManual,
            modifier = Modifier.fillMaxWidth().height(48.dp),
            shape = RoundedCornerShape(14.dp),
            colors = ButtonDefaults.outlinedButtonColors(
                contentColor = MaterialTheme.colorScheme.onPrimaryContainer,
            ),
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.onPrimaryContainer.copy(alpha = 0.55f)),
        ) {
            Text("手动输入地址")
        }
    }
}

@Composable
private fun GuideStep(number: String, text: String) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Surface(
            shape = CircleShape,
            color = MaterialTheme.colorScheme.primary,
            modifier = Modifier.size(28.dp),
        ) {
            Box(contentAlignment = Alignment.Center) {
                Text(number, color = MaterialTheme.colorScheme.onPrimary, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold)
            }
        }
        Spacer(Modifier.width(12.dp))
        Text(text, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurface)
    }
}

@Composable
private fun HostListContent(
    modifier: Modifier = Modifier,
    hosts: List<HostRecord>,
    onScan: () -> Unit,
    onManual: () -> Unit,
    onOpenHost: (HostRecord) -> Unit,
    onRename: (HostRecord) -> Unit,
    onDelete: (HostRecord) -> Unit,
) {
    Column(modifier = modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(start = 20.dp, end = 16.dp, top = 12.dp, bottom = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text("DSH Carry", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                Text("${hosts.size} 台主机", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            TextButton(
                onClick = onManual,
                colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onPrimaryContainer),
            ) { Text("手动输入") }
            Spacer(Modifier.width(4.dp))
            Button(onClick = onScan, contentPadding = PaddingValues(horizontal = 14.dp, vertical = 8.dp)) {
                Text("扫码添加")
            }
        }
        LazyColumn(
            modifier = Modifier.weight(1f).fillMaxWidth(),
            contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            items(hosts, key = { it.id }) { host ->
                HostCard(
                    host = host,
                    onClick = { onOpenHost(host) },
                    onRename = { onRename(host) },
                    onDelete = { onDelete(host) },
                )
            }
            item { Spacer(Modifier.height(8.dp)) }
        }
    }
}

@Composable
private fun HostCard(host: HostRecord, onClick: () -> Unit, onRename: () -> Unit, onDelete: () -> Unit) {
    Card(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick),
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        elevation = CardDefaults.cardElevation(defaultElevation = 1.dp),
    ) {
        Column(modifier = Modifier.padding(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 6.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        host.name,
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Spacer(Modifier.height(3.dp))
                    Text(
                        host.origin,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
                Spacer(Modifier.width(8.dp))
                SourceBadge(host)
            }
            Spacer(Modifier.height(8.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "最近访问：${formatLastUsed(host.lastUsedAt)}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.weight(1f),
                )
                TextButton(
                    onClick = onRename,
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onPrimaryContainer),
                ) {
                    Text("重命名")
                }
                TextButton(
                    onClick = onDelete,
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error),
                ) {
                    Text("删除", color = MaterialTheme.colorScheme.error)
                }
            }
        }
    }
}

@Composable
private fun SourceBadge(host: HostRecord) {
    val hostName = Uri.parse(host.origin).host ?: ""
    val isPrivate = HostUrlPolicy.isPrivateOrLoopbackHost(hostName)
    val label: String
    val container: androidx.compose.ui.graphics.Color
    val contentColor: androidx.compose.ui.graphics.Color
    when {
        host.kind == HostRecord.KIND_SERVICE -> {
            label = "中继"
            container = MaterialTheme.colorScheme.secondaryContainer
            contentColor = MaterialTheme.colorScheme.onSecondaryContainer
        }
        host.kind == HostRecord.KIND_LAN || isPrivate -> {
            label = "局域网"
            container = MaterialTheme.colorScheme.primaryContainer
            contentColor = MaterialTheme.colorScheme.onPrimaryContainer
        }
        else -> {
            label = "公网"
            container = MaterialTheme.colorScheme.tertiaryContainer
            contentColor = MaterialTheme.colorScheme.onTertiaryContainer
        }
    }
    Surface(shape = RoundedCornerShape(50), color = container) {
        Text(
            label,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
            style = MaterialTheme.typography.labelSmall,
            color = contentColor,
            fontWeight = FontWeight.Medium,
        )
    }
}

private fun formatLastUsed(timestamp: Long): String {
    if (timestamp <= 0L) return "尚未访问"
    return SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.getDefault()).format(Date(timestamp))
}

@Composable
private fun Footer(versionName: String, onCheckUpdates: () -> Unit) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(start = 20.dp, end = 12.dp, top = 4.dp, bottom = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            "DSH Carry v$versionName",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.weight(1f),
        )
        TextButton(
            onClick = onCheckUpdates,
            colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onPrimaryContainer),
        ) { Text("检查更新") }
    }
}

@Composable
private fun ManualEntryDialog(
    onDismiss: () -> Unit,
    onOpenPairing: (String) -> Unit,
    onOpenOrigin: (String) -> Unit,
) {
    var input by rememberSaveable { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("连接主机") },
        text = {
            Column {
                Text(
                    "粘贴电脑上的完整 /pair 配对链接，或输入已配对的 HTTPS / 局域网地址。",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Spacer(Modifier.height(12.dp))
                OutlinedTextField(
                    value = input,
                    onValueChange = {
                        input = it
                        error = null
                    },
                    label = { Text("配对链接或主机地址") },
                    placeholder = { Text("https://…/pair#pair=… 或 http://192.168.1.10:3000") },
                    isError = error != null,
                    singleLine = false,
                    maxLines = 4,
                    modifier = Modifier.fillMaxWidth(),
                )
                error?.let { message ->
                    Spacer(Modifier.height(8.dp))
                    Text(message, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                }
            }
        },
        confirmButton = {
            TextButton(onClick = {
                val message = submitManualInput(input, onOpenPairing, onOpenOrigin)
                error = message
            }, colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onPrimaryContainer)) { Text("连接") }
        },
        dismissButton = {
            TextButton(
                onClick = onDismiss,
                colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurfaceVariant),
            ) { Text("取消") }
        },
    )
}

/** Returns an error message, or null when the input was accepted and dispatched. */
private fun submitManualInput(
    rawInput: String,
    onOpenPairing: (String) -> Unit,
    onOpenOrigin: (String) -> Unit,
): String? {
    val raw = rawInput.trim()
    if (raw.isEmpty()) return "请输入配对链接或主机地址 (Invalid address: empty input)"
    if (looksLikePairingAttempt(raw)) {
        val link = HostUrlPolicy.parsePairingUrl(raw)
            ?: return "Invalid pairing code / 配对链接无效：请粘贴完整的 /pair 链接；公网必须使用 HTTPS，私网可使用 HTTP，且配对码不能为空。"
        onOpenPairing(link.url)
        return null
    }
    val candidate = if (raw.contains("://")) raw else "https://$raw"
    val origin = HostUrlPolicy.normalizeHostOrigin(candidate)
        ?: return "地址无效 (Invalid address)：仅支持已配对的 HTTPS 公网地址，或局域网/本机 http(s) 地址。"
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

@Composable
private fun RenameDialog(host: HostRecord, onDismiss: () -> Unit, onConfirm: (String) -> Boolean) {
    var name by remember { mutableStateOf(host.name) }
    var error by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("重命名主机") },
        text = {
            Column {
                OutlinedTextField(
                    value = name,
                    onValueChange = {
                        name = it
                        error = null
                    },
                    label = { Text("主机名称") },
                    singleLine = true,
                    isError = error != null,
                    modifier = Modifier.fillMaxWidth(),
                )
                error?.let {
                    Spacer(Modifier.height(8.dp))
                    Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                }
            }
        },
        confirmButton = {
            TextButton(onClick = {
                if (name.isBlank()) {
                    error = "名称不能为空"
                } else if (onConfirm(name)) {
                    onDismiss()
                } else {
                    error = "重命名失败，请重试"
                }
            }, colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onPrimaryContainer)) { Text("保存") }
        },
        dismissButton = {
            TextButton(
                onClick = onDismiss,
                colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurfaceVariant),
            ) { Text("取消") }
        },
    )
}

@Composable
private fun DeleteDialog(host: HostRecord, onDismiss: () -> Unit, onConfirm: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("删除主机？") },
        text = {
            Text("将移除「${host.name}」并清除该主机的登录 Cookie，之后需要重新扫码或输入地址配对。")
        },
        confirmButton = {
            TextButton(
                onClick = onConfirm,
                colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error),
            ) {
                Text("删除", color = MaterialTheme.colorScheme.error)
            }
        },
        dismissButton = {
            TextButton(
                onClick = onDismiss,
                colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurfaceVariant),
            ) { Text("取消") }
        },
    )
}
