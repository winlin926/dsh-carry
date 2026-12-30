package com.winlin926.dshcarry.ui

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.winlin926.dshcarry.BuildConfig
import com.winlin926.dshcarry.R

@Composable
internal fun AboutScreen(
    onBack: () -> Unit,
    onOpenGithub: () -> Unit,
    onOpenReleases: () -> Unit,
) {
    val colors = MaterialTheme.colorScheme
    val width = Modifier.widthIn(max = 600.dp).fillMaxWidth()
    val version = stringResource(R.string.settings_version_label, displayVersion(BuildConfig.VERSION_NAME))
    val versionLabel = stringResource(R.string.settings_about_version)
    val footerColor = colors.onSurfaceVariant.copy(alpha = .78f)

    Column(Modifier.fillMaxSize().background(pageTint).systemBarsPadding(), horizontalAlignment = Alignment.CenterHorizontally) {
        Row(
            width.heightIn(min = 65.dp).padding(start = 5.dp, end = 16.dp, bottom = 3.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(onClick = onBack) {
                Icon(painterResource(R.drawable.ic_arrow_back), stringResource(R.string.action_back), Modifier.size(24.dp))
            }
        }
        Column(
            width.weight(1f).verticalScroll(rememberScrollState()).padding(horizontal = pageInset + 1.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Column(
                Modifier.fillMaxWidth()
                    .padding(top = if (compactSettings) 16.dp else 26.dp, bottom = if (compactSettings) 24.dp else 32.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Surface(
                    Modifier.size(68.dp),
                    shape = RoundedCornerShape(18.dp),
                    color = Color.White,
                    border = BorderStroke(1.dp, colors.outlineVariant),
                ) {
                    Image(
                        painterResource(R.drawable.ic_dsh_logo_clean),
                        stringResource(R.string.hostlist_logo_content_description),
                        Modifier.fillMaxSize().padding(7.dp),
                    )
                }
                Spacer(Modifier.height(16.dp))
                Text(stringResource(R.string.app_name), Modifier.semantics { heading() },
                    fontSize = 22.sp, lineHeight = 28.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(4.dp))
                Text(version, Modifier.semantics { contentDescription = "$versionLabel $version" },
                    fontSize = 14.sp, lineHeight = 20.sp, color = colors.onSurfaceVariant)
                Spacer(Modifier.height(10.dp))
                Text(stringResource(R.string.hostlist_tagline), Modifier.widthIn(max = 260.dp),
                    fontSize = 13.5.sp, lineHeight = 20.sp, color = colors.onSurfaceVariant, textAlign = TextAlign.Center)
            }
            Surface(shape = RoundedCornerShape(if (compactSettings) 19.dp else 22.dp), color = colors.surface) {
                Column(Modifier.fillMaxWidth()) {
                    SettingRow(
                        stringResource(R.string.hostlist_github_repo),
                        Modifier.clickable(role = Role.Button, onClick = onOpenGithub),
                    ) { SettingsChevron() }
                    SettingsDivider()
                    SettingRow(
                        stringResource(R.string.settings_about_releases),
                        Modifier.clickable(role = Role.Button, onClick = onOpenReleases),
                    ) { SettingsChevron() }
                }
            }
        }
        Column(
            width.padding(horizontal = 20.dp, vertical = 22.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
            Text(stringResource(R.string.settings_about_footer), fontSize = 12.sp, lineHeight = 18.sp,
                color = footerColor, textAlign = TextAlign.Center)
            Text(AppUpdateHelper.REPOSITORY_URL.removePrefix("https://"), fontSize = 12.sp, lineHeight = 18.sp,
                color = footerColor, textAlign = TextAlign.Center)
        }
    }
}
