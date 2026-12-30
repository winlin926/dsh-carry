package com.winlin926.dshcarry.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.data.CacheKind
import com.winlin926.dshcarry.data.CacheSelection
import com.winlin926.dshcarry.data.CacheSize

@Composable
internal fun StorageSheet(
    initial: CacheSelection, size: CacheSize, clearing: Boolean, onDismiss: () -> Unit, onConfirm: (CacheSelection) -> Unit,
) {
    val owner = initial.owner
    val shared = owner?.shared == true
    var selected by remember { mutableStateOf(initial.kinds) }
    val shownSize = remember { size }
    val busy = clearing || shownSize != size
    val amount = selected.sumOf { shownSize[it] }
    val inset = if (compactSettings) 15.dp else 20.dp
    val colors = MaterialTheme.colorScheme
    CarrySheet(onDismiss, dismissOnBackPress = !busy) { close ->
        LaunchedEffect(size) {
            if (size != shownSize) close()
        }
        Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(bottom = 14.dp)) {
            Row(Modifier.fillMaxWidth().padding(start = inset, end = 9.dp, bottom = 12.dp)) {
                Column(Modifier.weight(1f).padding(top = 4.dp)) {
                    Text(stringResource(if (shared) R.string.storage_clear_shared else R.string.storage_clear),
                        Modifier.semantics { heading() }, fontSize = 20.sp, lineHeight = 29.sp, fontWeight = FontWeight.Bold)
                    val scope = when {
                        owner == null -> stringResource(R.string.storage_scope_all)
                        owner.name != null -> stringResource(R.string.storage_scope_one, owner.name)
                        else -> stringResource(R.string.storage_scope_shared)
                    }
                    Text(scope, Modifier.padding(top = 5.dp), fontSize = 13.5.sp, lineHeight = 19.sp, color = colors.onSurfaceVariant)
                }
                IconButton(onClick = close, enabled = !busy) {
                    Icon(Icons.Default.Close, stringResource(R.string.action_close), Modifier.size(21.dp), tint = colors.onSurfaceVariant)
                }
            }
            CacheKind.entries.filter { !shared || shownSize[it] > 0 }.forEachIndexed { index, kind ->
                if (index > 0) HorizontalDivider(Modifier.padding(start = inset + (if (compactSettings) 37.dp else 46.dp),
                    end = inset), color = colors.outlineVariant)
                CacheChoice(kind, shownSize[kind], kind in selected, inset, busy) { checked ->
                    selected = if (checked) selected + kind else selected - kind
                }
            }
            Column(Modifier.padding(horizontal = inset)) {
                Text(stringResource(R.string.storage_sheet_note), Modifier.padding(top = 13.dp, bottom = 17.dp),
                    fontSize = 13.sp, lineHeight = 20.sp, color = colors.onSurfaceVariant)
                val action = if (busy) stringResource(R.string.settings_cache_clearing)
                    else if (amount == 0L) stringResource(R.string.storage_select)
                    else stringResource(R.string.storage_confirm, formatCacheSize(amount))
                StorageAction(action, !busy && amount > 0L, busy) {
                    onConfirm(initial.copy(kinds = selected))
                }
            }
        }
    }
}

@Composable
private fun CacheChoice(kind: CacheKind, bytes: Long, checked: Boolean, inset: Dp, busy: Boolean, toggle: (Boolean) -> Unit) {
    val colors = MaterialTheme.colorScheme
    val (icon, description) = when (kind) {
        CacheKind.WEB -> R.drawable.ic_storage_web to R.string.storage_web_note
        CacheKind.OFFLINE -> R.drawable.ic_storage_chat to R.string.storage_chats_note
        CacheKind.PREVIEW -> R.drawable.ic_wallpaper_photo to R.string.storage_previews_note
    }
    val tint = if (bytes > 0) kind.tint else colors.onSurfaceVariant
    Row(Modifier.fillMaxWidth().heightIn(min = 70.dp)
        .toggleable(checked, enabled = !busy && bytes > 0, role = Role.Checkbox, onValueChange = toggle)
        .padding(horizontal = inset, vertical = 9.dp), verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(if (compactSettings) 8.dp else 11.dp)) {
        Box(Modifier.size(if (compactSettings) 29.dp else 35.dp).background(tint.copy(.13f), RoundedCornerShape(12.dp)),
            contentAlignment = Alignment.Center) {
            Icon(painterResource(icon), null, Modifier.size(20.dp), tint = tint)
        }
        Column(Modifier.weight(1f)) {
            Text(stringResource(kind.label), fontSize = 16.sp, lineHeight = 23.sp, fontWeight = FontWeight.Medium)
            Text(stringResource(if (bytes > 0) description else R.string.storage_empty), Modifier.padding(top = 2.dp),
                fontSize = 12.5.sp, lineHeight = 18.sp, color = colors.onSurfaceVariant)
        }
        Text(formatCacheSize(bytes), fontSize = if (compactSettings) 13.sp else 14.sp)
        val mark = Modifier.size(22.dp)
        if (checked) {
            Icon(Icons.Default.Check, null, mark.background(deviceAccent, CircleShape).padding(3.dp),
                tint = if (rememberAppDarkTheme()) Color(0xFF15283C) else Color.White)
        } else {
            Spacer(mark.border(1.7.dp, if (bytes > 0) colors.onSurfaceVariant.copy(.58f) else colors.outline, CircleShape))
        }
    }
}
