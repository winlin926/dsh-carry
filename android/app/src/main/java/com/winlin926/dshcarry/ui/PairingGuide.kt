package com.winlin926.dshcarry.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.fromHtml
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.winlin926.dshcarry.R

@Composable
internal fun PairingGuide(onDismiss: () -> Unit) {
    val colors = MaterialTheme.colorScheme
    val accent = pairingAccent
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = colors.surface,
        tonalElevation = 0.dp,
        title = { Text(stringResource(R.string.hostlist_pairing_guide), fontWeight = FontWeight.SemiBold) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(16.dp)) {
                val steps = listOf(R.string.hostlist_guide_step_1, R.string.hostlist_guide_step_2, R.string.hostlist_guide_step_3)
                steps.forEachIndexed { index, step ->
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Box(
                            Modifier.sizeIn(minWidth = 24.dp, minHeight = 24.dp).background(accent.copy(alpha = .1f), CircleShape),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text((index + 1).toString(), fontSize = 12.sp, fontWeight = FontWeight.Bold,
                                color = accent)
                        }
                        Text(AnnotatedString.fromHtml(stringResource(step)), fontSize = 14.sp, lineHeight = 22.sp,
                            color = colors.onSurfaceVariant)
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) { Text(stringResource(R.string.action_ok), color = accent) }
        },
    )
}
