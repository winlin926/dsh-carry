package com.winlin926.dshcarry.ui

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.winlin926.dshcarry.R

@Composable
internal fun BatteryDialog(
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Surface(
            modifier = Modifier.padding(horizontal = 20.dp, vertical = 16.dp).widthIn(max = 342.dp).fillMaxWidth(),
            shape = RoundedCornerShape(22.dp),
        ) {
            Column(Modifier.verticalScroll(rememberScrollState()).padding(horizontal = 22.dp).padding(top = 24.dp, bottom = 20.dp)) {
                Text(stringResource(R.string.settings_background_alerts), Modifier.semantics { heading() },
                    fontSize = 20.sp, lineHeight = 28.sp, fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.height(10.dp))
                Text(stringResource(R.string.settings_battery_message), color = colors.onSurfaceVariant, fontSize = 14.sp, lineHeight = 23.sp)
                Spacer(Modifier.height(22.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    TextButton(
                        onClick = onDismiss, modifier = Modifier.weight(1f).heightIn(min = 46.dp),
                        colors = ButtonDefaults.textButtonColors(containerColor = colors.background, contentColor = colors.onSurfaceVariant),
                    ) { Text(stringResource(R.string.settings_battery_later), fontSize = 15.sp) }
                    TextButton(
                        onClick = { onDismiss(); onConfirm() },
                        modifier = Modifier.weight(1f).heightIn(min = 46.dp),
                        colors = ButtonDefaults.textButtonColors(
                            containerColor = deviceBlue.copy(alpha = .12f),
                            contentColor = deviceAccent,
                        ),
                    ) { Text(stringResource(R.string.settings_battery_open), fontSize = 15.sp) }
                }
            }
        }
    }
}
