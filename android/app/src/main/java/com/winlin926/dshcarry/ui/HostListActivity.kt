package com.winlin926.dshcarry.ui

import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.res.Resources
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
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
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.BottomSheetDefaults
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.winlin926.dshcarry.BuildConfig
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.data.HostStore
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.net.HostProbeClient
import com.winlin926.dshcarry.net.HostProbeClient.ProbeBatch
import com.winlin926.dshcarry.net.HostUrlPolicy
import com.winlin926.dshcarry.update.ApkUpdateInstaller
import com.winlin926.dshcarry.update.InstallError
import com.winlin926.dshcarry.update.InstallResult
import com.winlin926.dshcarry.update.UpdateCheckError
import com.winlin926.dshcarry.update.UpdateCheckResult
import com.winlin926.dshcarry.update.UpdateChecker
import com.winlin926.dshcarry.update.UpdateManifest
import java.net.URI
import java.util.Locale

private sealed class ProbeUiState {
    object Checking : ProbeUiState()
    data class Online(val latencyMs: Long) : ProbeUiState()
    object Offline : ProbeUiState()
}

private sealed interface UpdateUiState {
    data object Idle : UpdateUiState
    data object Checking : UpdateUiState
    data object UpToDate : UpdateUiState
    data object NoRelease : UpdateUiState
    data class Available(val manifest: UpdateManifest) : UpdateUiState
    data class Installing(val manifest: UpdateManifest, val progress: Int) : UpdateUiState
    data class InstallFailed(val manifest: UpdateManifest, val message: String) : UpdateUiState
    data class Failed(val message: String) : UpdateUiState
}

private const val MINUTE_MS = 60_000L
private const val HOUR_MS = 60L * MINUTE_MS
private const val DAY_MS = 24L * HOUR_MS

class HostListActivity : ComponentActivity() {
    private lateinit var store: HostStore
    private lateinit var probeClient: HostProbeClient
    private val mainHandler = Handler(Looper.getMainLooper())
    private var hosts by mutableStateOf<List<HostRecord>>(emptyList())
    private var probeStates by mutableStateOf<Map<String, ProbeUiState>>(emptyMap())
    private var autoConnectLastHost by mutableStateOf(false)
    private var activeBatch: ProbeBatch? = null
    private var probeGeneration = 0L
    private var autoConnectChecked = false
    private var autoUpdateChecked = false
    private var updateCheckRunning = false
    private var pendingManualUpdateResult = false
    private var installRunning = false
    private var updateUiState by mutableStateOf<UpdateUiState>(UpdateUiState.Idle)
    private var showUpdateDialog by mutableStateOf(false)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        store = HostStore(applicationContext)
        probeClient = HostProbeClient()
        hosts = store.getAll()
        autoConnectLastHost = store.isAutoConnectLastHost()
        // A restored instance already had its chance to auto-open; never bounce back after rotation.
        autoConnectChecked = savedInstanceState != null
        setContent {
            DshCarryTheme {
                HostListScreen(
                    hosts = hosts,
                    probeStates = probeStates,
                    autoConnectLastHost = autoConnectLastHost,
                    updateState = updateUiState,
                    showUpdateDialog = showUpdateDialog,
                    versionName = BuildConfig.VERSION_NAME,
                    onRefresh = { refresh() },
                    onAutoConnectChange = { enabled ->
                        store.setAutoConnectLastHost(enabled)
                        autoConnectLastHost = enabled
                    },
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
                    onCheckUpdates = { checkForUpdates(manual = true) },
                    onDismissUpdateDialog = {
                        if (updateUiState !is UpdateUiState.Checking && updateUiState !is UpdateUiState.Installing) {
                            showUpdateDialog = false
                        }
                    },
                    onRetryUpdateCheck = { checkForUpdates(manual = true) },
                    onInstallUpdate = { manifest -> startInstall(manifest) },
                    onOpenReleases = { openReleasesPage() },
                )
            }
        }
    }

    override fun onResume() {
        super.onResume()
        if (!::store.isInitialized) return
        if (!autoConnectChecked) {
            autoConnectChecked = true
            if (tryAutoConnect()) return
        }
        refresh()
        if (!autoUpdateChecked) {
            autoUpdateChecked = true
            checkForUpdates(manual = false)
        }
    }

    /** Opens the most recently used host once on first launch when the user opted in. */
    private fun tryAutoConnect(): Boolean {
        if (intent?.getBooleanExtra(EXTRA_SKIP_AUTO_CONNECT, false) == true) return false
        if (!store.isAutoConnectLastHost()) return false
        val recent = store.getAll().firstOrNull() ?: return false
        openOrigin(recent.origin)
        return true
    }

    /** Reloads hosts and restarts the live probe batch (onResume, refresh button, rename/delete). */
    private fun refresh() {
        reloadHosts()
        startProbes()
    }

    private fun reloadHosts() {
        hosts = store.getAll()
        autoConnectLastHost = store.isAutoConnectLastHost()
    }

    private fun startProbes() {
        val generation = ++probeGeneration
        activeBatch?.cancel()
        activeBatch = null
        val origins = hosts.map { it.origin }
        if (origins.isEmpty()) {
            probeStates = emptyMap()
            return
        }
        probeStates = origins.associateWith { ProbeUiState.Checking }
        activeBatch = probeClient.probeAll(origins) { origin, result ->
            mainHandler.post {
                // Stale callbacks from a cancelled/superseded batch are dropped here as well.
                if (generation != probeGeneration) return@post
                val state = if (result.online) {
                    ProbeUiState.Online(result.latencyMs ?: 0L)
                } else {
                    ProbeUiState.Offline
                }
                probeStates = probeStates + (origin to state)
            }
        }
    }

    private fun openOrigin(origin: String) {
        val normalized = HostUrlPolicy.normalizeHostOrigin(origin) ?: return
        val host = Uri.parse(normalized).host ?: normalized
        val defaultKind = if (HostUrlPolicy.isPrivateOrLoopbackHost(host)) HostRecord.KIND_LAN else HostRecord.KIND_GATEWAY
        store.upsertOrigin(normalized, defaultName = host, defaultKind = defaultKind)
        reloadHosts()
        startActivity(
            Intent(this, SessionWebViewActivity::class.java)
                .putExtra(SessionWebViewActivity.EXTRA_ORIGIN, normalized),
        )
    }

    /** Manual checks always show a result dialog; automatic checks are silent unless an update exists. */
    private fun checkForUpdates(manual: Boolean) {
        if (installRunning) return
        if (updateCheckRunning) {
            if (manual) {
                pendingManualUpdateResult = true
                updateUiState = UpdateUiState.Checking
                showUpdateDialog = true
            }
            return
        }
        updateCheckRunning = true
        if (manual) {
            pendingManualUpdateResult = true
            updateUiState = UpdateUiState.Checking
            showUpdateDialog = true
        }
        val appContext = applicationContext
        Thread({
            val result: UpdateCheckResult = try {
                UpdateChecker(appContext).checkBlocking(force = manual)
            } catch (_: Throwable) {
                UpdateCheckResult.Error(UpdateCheckError.NETWORK)
            }
            mainHandler.post {
                updateCheckRunning = false
                if (isDestroyed) return@post
                val reportResult = pendingManualUpdateResult
                pendingManualUpdateResult = false
                when (result) {
                    is UpdateCheckResult.Available -> {
                        updateUiState = UpdateUiState.Available(result.manifest)
                        showUpdateDialog = true
                    }
                    is UpdateCheckResult.UpToDate -> if (reportResult) updateUiState = UpdateUiState.UpToDate
                    UpdateCheckResult.NoPublishedRelease -> if (reportResult) updateUiState = UpdateUiState.NoRelease
                    is UpdateCheckResult.Error -> if (reportResult) {
                        updateUiState = UpdateUiState.Failed(updateCheckErrorMessage(result.code))
                    }
                    is UpdateCheckResult.Throttled -> if (reportResult) updateUiState = UpdateUiState.UpToDate
                }
            }
        }, "dsh-update-check").start()
    }

    private fun updateCheckErrorMessage(code: UpdateCheckError): String = when (code) {
        UpdateCheckError.TIMEOUT -> getString(R.string.update_check_error_timeout)
        UpdateCheckError.NETWORK -> getString(R.string.update_check_error_network)
        UpdateCheckError.HTTP -> getString(R.string.update_check_error_http)
        UpdateCheckError.BLOCKED_URL, UpdateCheckError.TOO_MANY_REDIRECTS -> getString(R.string.update_check_error_blocked)
        UpdateCheckError.INVALID_MANIFEST, UpdateCheckError.RESPONSE_TOO_LARGE -> getString(R.string.update_check_error_invalid)
    }

    private fun installErrorMessage(code: InstallError): String = when (code) {
        InstallError.HASH_MISMATCH -> getString(R.string.update_install_error_checksum)
        InstallError.SIGNER_MISMATCH, InstallError.INSTALLED_SIGNER_UNAVAILABLE,
        InstallError.ARCHIVE_SIGNER_UNAVAILABLE -> getString(R.string.update_install_error_signer)
        InstallError.TOO_LARGE -> getString(R.string.update_install_error_too_large)
        InstallError.SIZE_MISMATCH -> getString(R.string.update_install_error_size)
        InstallError.NETWORK -> getString(R.string.update_install_error_network)
        InstallError.TIMEOUT -> getString(R.string.update_install_error_timeout)
        InstallError.HTTP -> getString(R.string.update_install_error_http)
        InstallError.BLOCKED_URL, InstallError.TOO_MANY_REDIRECTS -> getString(R.string.update_install_error_blocked)
        InstallError.PROVIDER_UNAVAILABLE, InstallError.INSTALLER_UNAVAILABLE -> getString(R.string.update_install_error_installer)
        InstallError.STORAGE -> getString(R.string.update_install_error_storage)
    }

    private fun startInstall(manifest: UpdateManifest) {
        if (installRunning || updateCheckRunning) return
        installRunning = true
        showUpdateDialog = true
        updateUiState = UpdateUiState.Installing(manifest, 0)
        val appContext = applicationContext
        Thread({
            val result: InstallResult = try {
                ApkUpdateInstaller(appContext).installBlocking(manifest) { progress ->
                    mainHandler.post {
                        if (!isDestroyed && updateUiState is UpdateUiState.Installing) {
                            updateUiState = UpdateUiState.Installing(manifest, progress)
                        }
                    }
                }
            } catch (_: Throwable) {
                InstallResult.Failed(InstallError.STORAGE)
            }
            mainHandler.post {
                installRunning = false
                if (isDestroyed) return@post
                when (result) {
                    is InstallResult.Started -> {
                        updateUiState = UpdateUiState.Idle
                        showUpdateDialog = false
                        Toast.makeText(this, getString(R.string.update_install_started_toast), Toast.LENGTH_SHORT).show()
                    }
                    is InstallResult.NeedsInstallPermission -> {
                        updateUiState = UpdateUiState.Available(manifest)
                        Toast.makeText(this, getString(R.string.update_install_permission_toast), Toast.LENGTH_LONG).show()
                        try {
                            startActivity(result.permissionIntent)
                        } catch (_: Exception) {
                            Toast.makeText(this, getString(R.string.update_install_settings_unavailable), Toast.LENGTH_SHORT).show()
                        }
                    }
                    is InstallResult.Failed -> {
                        updateUiState = UpdateUiState.InstallFailed(manifest, installErrorMessage(result.code))
                    }
                }
            }
        }, "dsh-update-install").start()
    }

    private fun openReleasesPage() {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(RELEASES_URL)))
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, getString(R.string.toast_no_browser), Toast.LENGTH_SHORT).show()
        }
    }

    override fun onDestroy() {
        probeGeneration++
        activeBatch?.cancel()
        activeBatch = null
        if (::probeClient.isInitialized) probeClient.close()
        mainHandler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    companion object {
        /** Pass as true when returning to the list from a session so it never auto-opens the host again. */
        const val EXTRA_SKIP_AUTO_CONNECT = "skip_auto_connect"
        private const val RELEASES_URL = "https://github.com/winlin926/dsh-carry/releases"
    }
}

@Composable
private fun HostListScreen(
    hosts: List<HostRecord>,
    probeStates: Map<String, ProbeUiState>,
    autoConnectLastHost: Boolean,
    updateState: UpdateUiState,
    showUpdateDialog: Boolean,
    versionName: String,
    onRefresh: () -> Unit,
    onAutoConnectChange: (Boolean) -> Unit,
    onScan: () -> Unit,
    onOpenHost: (HostRecord) -> Unit,
    onRename: (String, String) -> Boolean,
    onDelete: (String) -> Boolean,
    onOpenOrigin: (String) -> Unit,
    onOpenPairing: (String) -> Unit,
    onCheckUpdates: () -> Unit,
    onDismissUpdateDialog: () -> Unit,
    onRetryUpdateCheck: () -> Unit,
    onInstallUpdate: (UpdateManifest) -> Unit,
    onOpenReleases: () -> Unit,
) {
    var showManual by rememberSaveable { mutableStateOf(false) }
    var showSettings by rememberSaveable { mutableStateOf(false) }
    var actionTarget by remember { mutableStateOf<HostRecord?>(null) }
    var renameTarget by remember { mutableStateOf<HostRecord?>(null) }
    var deleteTarget by remember { mutableStateOf<HostRecord?>(null) }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .systemBarsPadding(),
    ) {
        if (showSettings) {
            BackHandler { showSettings = false }
            SettingsScreen(
                versionName = versionName,
                autoConnectLastHost = autoConnectLastHost,
                onAutoConnectChange = onAutoConnectChange,
                onManualEntry = {
                    showSettings = false
                    showManual = true
                },
                onCheckUpdates = onCheckUpdates,
                onBack = { showSettings = false },
            )
        } else {
            Column(modifier = Modifier.fillMaxSize()) {
                HostListTopBar(
                    hostCount = hosts.size,
                    onRefresh = onRefresh,
                    onSettings = { showSettings = true },
                )
                if (hosts.isEmpty()) {
                    // Empty body scrolls on small screens; the CTA dock stays pinned below it.
                    LazyColumn(
                        modifier = Modifier.weight(1f).fillMaxWidth(),
                        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 16.dp),
                        verticalArrangement = Arrangement.Center,
                    ) {
                        item(key = "empty") { EmptyContent() }
                    }
                    EmptyCtaDock(
                        onScan = onScan,
                        onManualEntry = { showManual = true },
                    )
                } else {
                    LazyColumn(
                        modifier = Modifier.weight(1f).fillMaxWidth(),
                        // 112dp tail keeps the last card clear of the bottom-right FAB at max scroll.
                        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 112.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        items(hosts, key = { it.id }) { host ->
                            HostCard(
                                host = host,
                                probeState = probeStates[host.origin] ?: ProbeUiState.Checking,
                                onClick = { onOpenHost(host) },
                                onMore = { actionTarget = host },
                            )
                        }
                    }
                }
            }
        }
        if (!showSettings && hosts.isNotEmpty()) {
            ExtendedFloatingActionButton(
                onClick = onScan,
                modifier = Modifier.align(Alignment.BottomEnd).padding(end = 20.dp, bottom = 20.dp),
                shape = RoundedCornerShape(16.dp),
                containerColor = MaterialTheme.colorScheme.primary,
                contentColor = MaterialTheme.colorScheme.onPrimary,
            ) {
                Icon(
                    painter = painterResource(R.drawable.ic_qr_scan),
                    contentDescription = null,
                    modifier = Modifier.size(22.dp),
                )
                Spacer(Modifier.width(10.dp))
                Text(
                    stringResource(R.string.hostlist_scan_add),
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }
    }

    actionTarget?.let { host ->
        HostActionsSheet(
            host = host,
            onDismiss = { actionTarget = null },
            onRename = {
                actionTarget = null
                renameTarget = host
            },
            onDelete = {
                actionTarget = null
                deleteTarget = host
            },
        )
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

    if (showUpdateDialog) {
        UpdateDialog(
            state = updateState,
            onDismiss = onDismissUpdateDialog,
            onRetryCheck = onRetryUpdateCheck,
            onInstall = onInstallUpdate,
            onOpenReleases = onOpenReleases,
        )
    }
}

@Composable
private fun EmptyContent(modifier: Modifier = Modifier) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 16.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        // The rounded logo sits directly on the canvas: no extra gray plate, card, or shadow.
        Image(
            painter = painterResource(R.drawable.ic_dsh_logo_clean),
            contentDescription = stringResource(R.string.hostlist_logo_content_description),
            modifier = Modifier
                .size(104.dp)
                .clip(RoundedCornerShape(26.dp)),
        )
        Spacer(Modifier.height(14.dp))
        Text(
            stringResource(R.string.app_name),
            style = MaterialTheme.typography.headlineMedium,
            fontWeight = FontWeight.Bold,
            color = MaterialTheme.colorScheme.onBackground,
        )
        Spacer(Modifier.height(6.dp))
        Text(
            stringResource(R.string.hostlist_tagline),
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(24.dp))
        Surface(
            shape = RoundedCornerShape(16.dp),
            color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
            tonalElevation = 0.dp,
            shadowElevation = 0.dp,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Column(
                modifier = Modifier.padding(horizontal = 18.dp, vertical = 18.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                GuideStep("1", stringResource(R.string.hostlist_guide_step_1))
                GuideStep("2", stringResource(R.string.hostlist_guide_step_2))
                GuideStep("3", stringResource(R.string.hostlist_guide_step_3))
            }
        }
    }
}

/** Pinned empty-state CTA: full-width primary scan button with a quiet manual-entry link right below. */
@Composable
private fun EmptyCtaDock(
    onScan: () -> Unit,
    onManualEntry: () -> Unit,
) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(start = 20.dp, end = 20.dp, top = 12.dp, bottom = 12.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Button(
            onClick = onScan,
            modifier = Modifier.fillMaxWidth().height(52.dp),
            shape = RoundedCornerShape(14.dp),
            colors = ButtonDefaults.buttonColors(
                containerColor = MaterialTheme.colorScheme.primary,
                contentColor = MaterialTheme.colorScheme.onPrimary,
            ),
            contentPadding = PaddingValues(horizontal = 20.dp),
        ) {
            Icon(
                painter = painterResource(R.drawable.ic_qr_scan),
                contentDescription = null,
                modifier = Modifier.size(20.dp),
            )
            Spacer(Modifier.width(9.dp))
            Text(
                stringResource(R.string.hostlist_scan_add),
                style = MaterialTheme.typography.titleSmall,
                fontWeight = FontWeight.SemiBold,
            )
        }
        TextButton(
            onClick = onManualEntry,
            colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onPrimaryContainer),
        ) {
            Text(
                stringResource(R.string.hostlist_manual_entry_button),
                style = MaterialTheme.typography.bodyMedium,
                fontWeight = FontWeight.SemiBold,
            )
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
private fun HostListTopBar(
    hostCount: Int,
    onRefresh: () -> Unit,
    onSettings: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth().padding(start = 20.dp, end = 4.dp, top = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            stringResource(R.string.app_name),
            style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.Bold,
            color = MaterialTheme.colorScheme.onBackground,
        )
        if (hostCount > 0) {
            Spacer(Modifier.width(10.dp))
            Surface(
                shape = RoundedCornerShape(50),
                color = MaterialTheme.colorScheme.surfaceVariant,
                tonalElevation = 0.dp,
            ) {
                Text(
                    pluralStringResource(R.plurals.hostlist_host_count, hostCount, hostCount),
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    fontWeight = FontWeight.Medium,
                )
            }
        }
        Spacer(Modifier.weight(1f))
        if (hostCount > 0) {
            IconButton(onClick = onRefresh) {
                Icon(
                    imageVector = Icons.Filled.Refresh,
                    contentDescription = stringResource(R.string.action_refresh),
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.size(22.dp),
                )
            }
        }
        IconButton(onClick = onSettings) {
            Icon(
                painter = painterResource(R.drawable.ic_settings),
                contentDescription = stringResource(R.string.action_settings),
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(22.dp),
            )
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun HostCard(
    host: HostRecord,
    probeState: ProbeUiState,
    onClick: () -> Unit,
    onMore: () -> Unit,
) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
        elevation = CardDefaults.cardElevation(defaultElevation = 0.dp),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .combinedClickable(
                    onLongClickLabel = stringResource(R.string.hostlist_card_menu_description, host.name),
                    onLongClick = onMore,
                    onClick = onClick,
                )
                .padding(start = 16.dp, end = 4.dp, top = 12.dp, bottom = 12.dp),
            verticalAlignment = Alignment.Top,
        ) {
            Column(modifier = Modifier.weight(1f)) {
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
                ProbeStatus(probeState)
                Spacer(Modifier.height(4.dp))
                Text(
                    secondaryInfoText(host),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            // Separate click target: the overflow button opens the sheet without opening the host.
            IconButton(onClick = onMore) {
                Icon(
                    imageVector = Icons.Filled.MoreVert,
                    contentDescription = stringResource(R.string.hostlist_card_menu_description, host.name),
                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

/** Shared Material 3 sheet chrome: pure white / #2C2C2E surface, 24dp top corners, no tonal tint. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DshBottomSheet(
    onDismiss: () -> Unit,
    content: @Composable ColumnScope.() -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = MaterialTheme.colorScheme.surface,
        contentColor = MaterialTheme.colorScheme.onSurface,
        tonalElevation = 0.dp,
        shape = RoundedCornerShape(topStart = 24.dp, topEnd = 24.dp),
        dragHandle = { BottomSheetDefaults.DragHandle() },
        content = content,
    )
}

@Composable
private fun SheetHeader(title: String, subtitle: String? = null) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(start = 24.dp, end = 24.dp, top = 4.dp, bottom = 12.dp),
    ) {
        Text(
            title,
            style = MaterialTheme.typography.titleLarge,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        if (subtitle != null) {
            Spacer(Modifier.height(4.dp))
            Text(
                subtitle,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

@Composable
private fun SheetRow(
    iconRes: Int,
    label: String,
    modifier: Modifier = Modifier,
    contentColor: Color = MaterialTheme.colorScheme.onSurface,
) {
    Row(
        modifier = modifier.fillMaxWidth().height(52.dp).padding(horizontal = 24.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            painter = painterResource(iconRes),
            contentDescription = null,
            tint = contentColor,
            modifier = Modifier.size(22.dp),
        )
        Spacer(Modifier.width(16.dp))
        Text(
            label,
            style = MaterialTheme.typography.bodyLarge,
            color = contentColor,
            fontWeight = FontWeight.Medium,
            modifier = Modifier.weight(1f),
        )
    }
}

@Composable
private fun HostActionsSheet(
    host: HostRecord,
    onDismiss: () -> Unit,
    onRename: () -> Unit,
    onDelete: () -> Unit,
) {
    DshBottomSheet(onDismiss = onDismiss) {
        Column(
            modifier = Modifier.fillMaxWidth().navigationBarsPadding().padding(bottom = 16.dp),
        ) {
            SheetHeader(title = host.name, subtitle = hostActionsSubtitle(host))
            SheetRow(
                iconRes = R.drawable.ic_edit,
                label = stringResource(R.string.action_rename),
                modifier = Modifier.clickable(onClick = onRename),
            )
            HorizontalDivider(
                modifier = Modifier.padding(horizontal = 24.dp),
                thickness = 1.dp,
                color = MaterialTheme.colorScheme.outlineVariant,
            )
            SheetRow(
                iconRes = R.drawable.ic_delete,
                label = stringResource(R.string.hostlist_delete_action),
                modifier = Modifier.clickable(onClick = onDelete),
                contentColor = MaterialTheme.colorScheme.error,
            )
        }
    }
}

/** Full-screen grouped settings page: background canvas, pure-surface 16dp cards, no elevation. */
@Composable
private fun SettingsScreen(
    versionName: String,
    autoConnectLastHost: Boolean,
    onAutoConnectChange: (Boolean) -> Unit,
    onManualEntry: () -> Unit,
    onCheckUpdates: () -> Unit,
    onBack: () -> Unit,
) {
    Column(
        modifier = Modifier.fillMaxSize().background(MaterialTheme.colorScheme.background),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(start = 4.dp, end = 16.dp, top = 8.dp, bottom = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(onClick = onBack) {
                Icon(
                    painter = painterResource(R.drawable.ic_arrow_back),
                    contentDescription = stringResource(R.string.action_back),
                    tint = MaterialTheme.colorScheme.onBackground,
                    modifier = Modifier.size(22.dp),
                )
            }
            Spacer(Modifier.width(4.dp))
            Text(
                stringResource(R.string.action_settings),
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.Bold,
                color = MaterialTheme.colorScheme.onBackground,
            )
        }
        Column(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(20.dp),
        ) {
            SettingsSection(title = stringResource(R.string.settings_section_connection)) {
                SettingsClickableRow(
                    iconRes = R.drawable.ic_link,
                    label = stringResource(R.string.hostlist_manual_entry_button),
                    onClick = onManualEntry,
                ) {
                    SettingsChevron()
                }
                SettingsRowDivider()
                SettingsSwitchRow(
                    iconRes = R.drawable.ic_auto_connect,
                    label = stringResource(R.string.hostlist_auto_connect_last_host),
                    checked = autoConnectLastHost,
                    onCheckedChange = onAutoConnectChange,
                )
            }
            SettingsSection(title = stringResource(R.string.settings_section_about)) {
                SettingsClickableRow(
                    iconRes = R.drawable.ic_update,
                    label = stringResource(R.string.hostlist_check_updates),
                    onClick = onCheckUpdates,
                ) {
                    Text(
                        stringResource(R.string.settings_version_label, versionName),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Spacer(Modifier.width(4.dp))
                    SettingsChevron()
                }
            }
        }
    }
}

@Composable
private fun SettingsSection(
    title: String,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(7.dp),
    ) {
        Text(
            title,
            modifier = Modifier.padding(horizontal = 8.dp),
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.SemiBold,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Surface(
            modifier = Modifier.fillMaxWidth(),
            shape = RoundedCornerShape(16.dp),
            color = MaterialTheme.colorScheme.surface,
            border = BorderStroke(1.dp, MaterialTheme.colorScheme.outlineVariant),
            tonalElevation = 0.dp,
            shadowElevation = 0.dp,
        ) {
            Column(modifier = Modifier.fillMaxWidth(), content = content)
        }
    }
}

@Composable
private fun SettingsIconBox(iconRes: Int) {
    Surface(
        modifier = Modifier.size(28.dp),
        shape = RoundedCornerShape(8.dp),
        color = MaterialTheme.colorScheme.surfaceVariant,
        tonalElevation = 0.dp,
    ) {
        Box(contentAlignment = Alignment.Center) {
            Icon(
                painter = painterResource(iconRes),
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.size(16.dp),
            )
        }
    }
}

@Composable
private fun SettingsClickableRow(
    iconRes: Int,
    label: String,
    onClick: () -> Unit,
    trailing: @Composable () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 54.dp)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(start = 16.dp, end = 14.dp, top = 10.dp, bottom = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SettingsIconBox(iconRes)
        Spacer(Modifier.width(13.dp))
        Text(
            label,
            style = MaterialTheme.typography.bodyLarge,
            fontWeight = FontWeight.Medium,
            color = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.weight(1f),
        )
        Spacer(Modifier.width(8.dp))
        trailing()
    }
}

@Composable
private fun SettingsSwitchRow(
    iconRes: Int,
    label: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 54.dp)
            .toggleable(value = checked, role = Role.Switch, onValueChange = onCheckedChange)
            .padding(start = 16.dp, end = 14.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SettingsIconBox(iconRes)
        Spacer(Modifier.width(13.dp))
        Text(
            label,
            style = MaterialTheme.typography.bodyLarge,
            fontWeight = FontWeight.Medium,
            color = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.weight(1f),
        )
        Spacer(Modifier.width(8.dp))
        Switch(
            checked = checked,
            onCheckedChange = null,
            colors = dshSwitchColors(),
        )
    }
}

@Composable
private fun SettingsChevron() {
    Icon(
        painter = painterResource(R.drawable.ic_chevron_right),
        contentDescription = null,
        tint = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.size(16.dp),
    )
}

@Composable
private fun SettingsRowDivider() {
    HorizontalDivider(
        modifier = Modifier.padding(start = 48.dp),
        thickness = 1.dp,
        color = MaterialTheme.colorScheme.outlineVariant,
    )
}


@Composable
private fun ProbeStatus(state: ProbeUiState) {
    val text = when (state) {
        ProbeUiState.Checking -> stringResource(R.string.hostlist_status_checking)
        is ProbeUiState.Online -> stringResource(R.string.hostlist_status_online, state.latencyMs)
        ProbeUiState.Offline -> stringResource(R.string.hostlist_status_offline)
    }
    // colorScheme.secondary is exactly #16845C in light and #52C997 in dark.
    val color = if (state is ProbeUiState.Online) MaterialTheme.colorScheme.secondary else MaterialTheme.colorScheme.onSurfaceVariant
    Row(verticalAlignment = Alignment.CenterVertically) {
        if (state is ProbeUiState.Online) {
            Box(modifier = Modifier.size(7.dp).clip(CircleShape).background(color))
            Spacer(Modifier.width(5.dp))
        }
        Text(text = text, style = MaterialTheme.typography.bodySmall, color = color, fontWeight = FontWeight.Medium)
    }
}

@Composable
private fun secondaryInfoText(host: HostRecord): String {
    val lastUsed = relativeLastUsed(host.lastUsedAt, System.currentTimeMillis())
    return stringResource(R.string.hostlist_last_used, lastUsed)
}

/** Relative "last used" label, recomputed on every recomposition/refresh. */
@Composable
private fun relativeLastUsed(timestamp: Long, now: Long): String {
    if (timestamp <= 0L) return stringResource(R.string.hostlist_last_used_never)
    val elapsed = now - timestamp
    return when {
        elapsed < MINUTE_MS -> stringResource(R.string.hostlist_relative_just_now)
        elapsed < HOUR_MS -> {
            val minutes = (elapsed / MINUTE_MS).toInt()
            pluralStringResource(R.plurals.hostlist_relative_minutes_ago, minutes, minutes)
        }
        elapsed < DAY_MS -> {
            val hours = (elapsed / HOUR_MS).toInt()
            pluralStringResource(R.plurals.hostlist_relative_hours_ago, hours, hours)
        }
        else -> {
            val days = (elapsed / DAY_MS).toInt()
            pluralStringResource(R.plurals.hostlist_relative_days_ago, days, days)
        }
    }
}

@Composable
private fun hostActionsSubtitle(host: HostRecord): String {
    val fingerprint = host.fingerprint?.trim()?.takeIf { it.isNotEmpty() }?.take(8)?.uppercase(Locale.ROOT)
    return if (fingerprint != null) {
        stringResource(R.string.hostlist_actions_subtitle_fingerprint, host.origin, fingerprint)
    } else {
        host.origin
    }
}

@Composable
private fun SourceBadge(host: HostRecord) {
    val hostName = Uri.parse(host.origin).host ?: ""
    val isPrivate = HostUrlPolicy.isPrivateOrLoopbackHost(hostName)
    val label: String
    val container: Color
    val contentColor: Color
    when {
        host.kind == HostRecord.KIND_SERVICE -> {
            label = stringResource(R.string.hostlist_badge_relay)
            container = MaterialTheme.colorScheme.secondaryContainer
            contentColor = MaterialTheme.colorScheme.onSecondaryContainer
        }
        host.kind == HostRecord.KIND_LAN || isPrivate -> {
            label = stringResource(R.string.hostlist_badge_lan)
            container = MaterialTheme.colorScheme.primaryContainer
            contentColor = MaterialTheme.colorScheme.onPrimaryContainer
        }
        else -> {
            label = stringResource(R.string.hostlist_badge_public)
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

@Composable
private fun ManualEntryDialog(
    onDismiss: () -> Unit,
    onOpenPairing: (String) -> Unit,
    onOpenOrigin: (String) -> Unit,
) {
    var input by rememberSaveable { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    val resources = LocalContext.current.resources
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = MaterialTheme.colorScheme.surface,
        tonalElevation = 0.dp,
        title = { Text(stringResource(R.string.hostlist_manual_dialog_title)) },
        text = {
            Column {
                Text(
                    stringResource(R.string.hostlist_manual_dialog_description),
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
                    label = { Text(stringResource(R.string.hostlist_manual_dialog_label)) },
                    placeholder = { Text(stringResource(R.string.hostlist_manual_dialog_placeholder)) },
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
                error = submitManualInput(input, onOpenPairing, onOpenOrigin, resources)
            }, colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onPrimaryContainer)) {
                Text(stringResource(R.string.action_connect))
            }
        },
        dismissButton = {
            TextButton(
                onClick = onDismiss,
                colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurfaceVariant),
            ) { Text(stringResource(R.string.action_cancel)) }
        },
    )
}

@Composable
private fun UpdateDialog(
    state: UpdateUiState,
    onDismiss: () -> Unit,
    onRetryCheck: () -> Unit,
    onInstall: (UpdateManifest) -> Unit,
    onOpenReleases: () -> Unit,
) {
    val resources = LocalContext.current.resources
    var title: String
    var body: String
    var confirmLabel: String? = null
    var confirmAction: (() -> Unit)? = null
    var dismissLabel: String? = null
    var dismissAction: (() -> Unit)? = null
    var progress: Int? = null
    when (state) {
        UpdateUiState.Idle -> return
        UpdateUiState.Checking -> {
            title = stringResource(R.string.update_dialog_checking_title)
            body = stringResource(R.string.update_dialog_checking_text)
        }
        UpdateUiState.UpToDate -> {
            title = stringResource(R.string.update_dialog_up_to_date_title)
            body = stringResource(R.string.update_up_to_date)
            confirmLabel = stringResource(R.string.action_ok)
            confirmAction = onDismiss
        }
        UpdateUiState.NoRelease -> {
            title = stringResource(R.string.update_dialog_no_release_title)
            body = stringResource(R.string.update_dialog_no_release_text)
            confirmLabel = stringResource(R.string.update_dialog_open_releases)
            confirmAction = {
                onOpenReleases()
                onDismiss()
            }
            dismissLabel = stringResource(R.string.action_close)
            dismissAction = onDismiss
        }
        is UpdateUiState.Available -> {
            val manifest = state.manifest
            title = stringResource(R.string.update_available_title)
            body = stringResource(
                R.string.update_dialog_available_text,
                manifest.versionName,
                manifest.versionCode,
                formatUpdateSize(manifest.size),
            ) + "\n\n" + releaseNotesForCurrentLocale(resources, manifest)
            confirmLabel = stringResource(R.string.update_dialog_install_action)
            confirmAction = { onInstall(manifest) }
            dismissLabel = stringResource(R.string.update_later_action)
            dismissAction = onDismiss
        }
        is UpdateUiState.Installing -> {
            val currentProgress = state.progress.coerceIn(0, 100)
            progress = currentProgress
            title = stringResource(R.string.update_install_progress_title)
            body = if (currentProgress >= 100) {
                stringResource(R.string.update_install_verifying_text)
            } else {
                stringResource(R.string.update_install_progress_text, state.manifest.versionName, currentProgress)
            }
        }
        is UpdateUiState.InstallFailed -> {
            title = stringResource(R.string.update_failed_title)
            body = state.message
            confirmLabel = stringResource(R.string.action_retry)
            confirmAction = { onInstall(state.manifest) }
            dismissLabel = stringResource(R.string.action_close)
            dismissAction = onDismiss
        }
        is UpdateUiState.Failed -> {
            title = stringResource(R.string.update_check_failed_title)
            body = state.message
            confirmLabel = stringResource(R.string.action_retry)
            confirmAction = onRetryCheck
            dismissLabel = stringResource(R.string.action_close)
            dismissAction = onDismiss
        }
    }
    val busy = state is UpdateUiState.Checking || state is UpdateUiState.Installing
    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        containerColor = MaterialTheme.colorScheme.surface,
        tonalElevation = 0.dp,
        title = { Text(title, fontWeight = FontWeight.SemiBold) },
        text = {
            Column {
                if (progress != null) {
                    LinearProgressIndicator(
                        progress = { progress.coerceIn(0, 100) / 100f },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Spacer(Modifier.height(14.dp))
                }
                Text(
                    body,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        },
        confirmButton = {
            val label = confirmLabel
            val action = confirmAction
            if (label != null && action != null) {
                TextButton(
                    onClick = action,
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onPrimaryContainer),
                ) { Text(label) }
            }
        },
        dismissButton = {
            val label = dismissLabel
            val action = dismissAction
            if (label != null && action != null) {
                TextButton(
                    onClick = action,
                    colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurfaceVariant),
                ) { Text(label) }
            }
        },
    )
}

private fun formatUpdateSize(bytes: Long): String = when {
    bytes >= 1024L * 1024L -> String.format(Locale.US, "%.1f MiB", bytes / (1024.0 * 1024.0))
    bytes >= 1024L -> String.format(Locale.US, "%.1f KiB", bytes / 1024.0)
    else -> "$bytes B"
}

private fun releaseNotesForCurrentLocale(resources: Resources, manifest: UpdateManifest): String {
    val language = resources.configuration.locales[0].language.lowercase(Locale.ROOT)
    return if (language.startsWith("zh")) manifest.notes.zh else manifest.notes.en
}


/** Returns a localized error message, or null when the input was accepted and dispatched. */
private fun submitManualInput(
    rawInput: String,
    onOpenPairing: (String) -> Unit,
    onOpenOrigin: (String) -> Unit,
    resources: Resources,
): String? {
    val raw = rawInput.trim()
    if (raw.isEmpty()) return resources.getString(R.string.hostlist_error_empty)
    if (looksLikePairingAttempt(raw)) {
        val link = HostUrlPolicy.parsePairingUrl(raw)
            ?: return resources.getString(R.string.hostlist_error_invalid_pairing)
        onOpenPairing(link.url)
        return null
    }
    val candidate = if (raw.contains("://")) raw else "https://$raw"
    val origin = HostUrlPolicy.normalizeHostOrigin(candidate)
        ?: return resources.getString(R.string.hostlist_error_invalid_address)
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
    val resources = LocalContext.current.resources
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = MaterialTheme.colorScheme.surface,
        tonalElevation = 0.dp,
        title = { Text(stringResource(R.string.hostlist_rename_dialog_title)) },
        text = {
            Column {
                OutlinedTextField(
                    value = name,
                    onValueChange = {
                        name = it
                        error = null
                    },
                    label = { Text(stringResource(R.string.hostlist_rename_dialog_label)) },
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
                    error = resources.getString(R.string.hostlist_error_name_empty)
                } else if (onConfirm(name)) {
                    onDismiss()
                } else {
                    error = resources.getString(R.string.hostlist_error_rename_failed)
                }
            }, colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onPrimaryContainer)) {
                Text(stringResource(R.string.action_save))
            }
        },
        dismissButton = {
            TextButton(
                onClick = onDismiss,
                colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurfaceVariant),
            ) { Text(stringResource(R.string.action_cancel)) }
        },
    )
}

@Composable
private fun DeleteDialog(host: HostRecord, onDismiss: () -> Unit, onConfirm: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = MaterialTheme.colorScheme.surface,
        tonalElevation = 0.dp,
        title = { Text(stringResource(R.string.hostlist_delete_dialog_title)) },
        text = {
            Text(stringResource(R.string.hostlist_delete_dialog_text, host.name))
        },
        confirmButton = {
            TextButton(
                onClick = onConfirm,
                colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.error),
            ) {
                Text(stringResource(R.string.action_delete), color = MaterialTheme.colorScheme.error)
            }
        },
        dismissButton = {
            TextButton(
                onClick = onDismiss,
                colors = ButtonDefaults.textButtonColors(contentColor = MaterialTheme.colorScheme.onSurfaceVariant),
            ) { Text(stringResource(R.string.action_cancel)) }
        },
    )
}
