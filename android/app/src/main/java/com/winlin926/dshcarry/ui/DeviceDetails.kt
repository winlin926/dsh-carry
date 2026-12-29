package com.winlin926.dshcarry.ui

import android.os.Build
import android.widget.Toast
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.model.ConnectionMode
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.HostRouteView

@Composable
internal fun DeviceDetails(
    host: HostRecord,
    view: HostRouteView,
    onDismiss: () -> Unit,
    onRename: (String, String) -> Boolean,
    onWallpaper: () -> Unit,
    onSelectMode: (ConnectionMode) -> Unit,
    onDelete: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    var renaming by rememberSaveable(host.id) { mutableStateOf(false) }
    var deleting by rememberSaveable(host.id) { mutableStateOf(false) }
    Column(
        Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(bottom = 30.dp),
    ) {
        SheetHeader(host.name, onDismiss) {
            TextButton(onClick = { renaming = true }, colors = ButtonDefaults.textButtonColors(contentColor = carryAccent)) {
                Icon(painterResource(R.drawable.ic_edit), null, Modifier.size(16.dp))
                Spacer(Modifier.width(5.dp))
                Text(stringResource(R.string.host_detail_rename))
            }
        }
        WallpaperEntry(host.id, onWallpaper)
        DetailGroup(stringResource(R.string.settings_connection_route)) {
            Column(Modifier.selectableGroup()) {
                ConnectionMode.entries.forEachIndexed { index, mode ->
                    if (index > 0) HorizontalDivider()
                    val selected = host.mode == mode
                    Row(
                        Modifier.fillMaxWidth().heightIn(min = 55.dp)
                            .selectable(selected, role = Role.RadioButton) { if (!selected) onSelectMode(mode) }
                            .padding(horizontal = 16.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(connectionModeLabel(mode), Modifier.weight(1f), fontSize = 15.sp,
                            color = if (selected) carryAccent else colors.onSurface,
                            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal)
                        if (selected) Icon(painterResource(R.drawable.ic_check), null, Modifier.size(18.dp), tint = carryAccent)
                    }
                }
            }
        }
        DetailGroup(stringResource(R.string.route_latency)) {
            if (view.routes.isEmpty()) Text(stringResource(R.string.connection_unavailable), Modifier.padding(16.dp))
            // Keep addresses in a stable order while probe results arrive.
            view.routes.sortedWith(compareBy({ it.route.type }, { it.route.origin })).forEachIndexed { index, state ->
                if (index > 0) HorizontalDivider()
                val origin = state.route.origin
                Row(
                    Modifier.fillMaxWidth().clickable(role = Role.Button) {
                        val copied = runCatching { clipboard.setText(AnnotatedString(origin)) }.isSuccess
                        if (!copied || Build.VERSION.SDK_INT < 33) {
                            val message = if (copied) R.string.host_detail_copied else R.string.host_detail_copy_failed
                            Toast.makeText(context, message, Toast.LENGTH_SHORT).show()
                        }
                    }.padding(horizontal = 16.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Column(Modifier.weight(1f)) {
                        val fastest = view.routes.size > 1 && state == view.fastest
                        val suffix = if (fastest) stringResource(R.string.host_route_fastest_suffix) else ""
                        Text(routeLabel(state.route.type) + suffix, fontSize = 15.sp)
                        Text(origin, color = colors.onSurfaceVariant, fontSize = 12.sp, lineHeight = 18.sp)
                    }
                    RouteStatus(state.health, state.latencyMs)
                }
            }
            host.fingerprint?.let {
                HorizontalDivider()
                Row(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(stringResource(R.string.host_detail_label_fingerprint), Modifier.weight(1f), fontSize = 14.sp)
                    Text(it.take(8).uppercase(), fontSize = 13.sp, color = colors.onSurfaceVariant, fontFamily = FontFamily.Monospace)
                }
            }
        }
        Spacer(Modifier.height(20.dp))
        Surface(onClick = { deleting = true }, color = colors.surfaceContainer, shape = RoundedCornerShape(16.dp)) {
            Text(stringResource(R.string.hostlist_delete_action), Modifier.fillMaxWidth().padding(16.dp),
                fontSize = 15.sp, fontWeight = FontWeight.Medium, color = colors.error)
        }
    }
    if (renaming) RenameDeviceDialog(host, onDismiss = { renaming = false }, onRename = onRename)
    if (deleting) AlertDialog(
        onDismissRequest = { deleting = false },
        title = { Text(stringResource(R.string.hostlist_delete_dialog_title)) },
        text = { Text(stringResource(R.string.hostlist_delete_dialog_text, host.name)) },
        confirmButton = {
            TextButton(onClick = { deleting = false; onDelete() }) {
                Text(stringResource(R.string.action_delete), color = colors.error)
            }
        },
        dismissButton = {
            TextButton(onClick = { deleting = false }) { Text(stringResource(R.string.action_cancel), color = colors.onSurfaceVariant) }
        },
    )
}

@Composable
private fun DetailGroup(title: String, content: @Composable ColumnScope.() -> Unit) {
    Text(title, Modifier.padding(start = 5.dp, top = 16.dp, bottom = 8.dp),
        fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, fontWeight = FontWeight.Medium)
    Surface(shape = RoundedCornerShape(16.dp), color = MaterialTheme.colorScheme.surfaceContainer) {
        Column(Modifier.fillMaxWidth(), content = content)
    }
}

@Composable
private fun RenameDeviceDialog(host: HostRecord, onDismiss: () -> Unit, onRename: (String, String) -> Boolean) {
    val focus = remember { FocusRequester() }
    var draft by rememberSaveable(stateSaver = TextFieldValue.Saver) {
        mutableStateOf(TextFieldValue(host.name, TextRange(0, host.name.length)))
    }
    val name = draft.text.trim()
    val changed = name.isNotEmpty() && name != host.name
    val save = { if (changed && onRename(host.id, name)) onDismiss() }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text(stringResource(R.string.host_detail_rename_title)) },
        text = {
            OutlinedTextField(
                value = draft, onValueChange = { draft = it }, singleLine = true,
                modifier = Modifier.fillMaxWidth().focusRequester(focus), shape = RoundedCornerShape(14.dp),
                placeholder = { Text(stringResource(R.string.host_detail_rename_placeholder)) },
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { save() }),
            )
            LaunchedEffect(Unit) { focus.requestFocus() }
        },
        confirmButton = { TextButton(onClick = save, enabled = changed) { Text(stringResource(R.string.action_save)) } },
        dismissButton = { TextButton(onClick = onDismiss) { Text(stringResource(R.string.action_cancel)) } },
    )
}
