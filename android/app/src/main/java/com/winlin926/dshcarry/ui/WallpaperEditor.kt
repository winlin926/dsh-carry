package com.winlin926.dshcarry.ui

import android.graphics.Bitmap
import android.content.ActivityNotFoundException
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia
import androidx.compose.animation.Crossfade
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.model.DeviceWallpaper
import com.winlin926.dshcarry.model.HostRecord
import com.winlin926.dshcarry.model.WallpaperCrop
import java.io.IOException
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
internal fun WallpaperEditor(host: HostRecord, duplicate: Boolean, onBack: () -> Unit, onDone: () -> Unit) {
    val context = LocalContext.current
    val store = rememberWallpaperStore()
    val scope = rememberCoroutineScope()
    val saved = remember(host.id) { store.get(host.id) }
    var draft by remember { mutableStateOf(saved) }
    var recent by remember { mutableStateOf<DeviceWallpaper?>(null) }
    var photo by remember { mutableStateOf<Bitmap?>(null) }
    var loading by remember { mutableStateOf(saved.photoId != null) }
    var saving by remember { mutableStateOf(false) }
    fun openFailed() {
        Toast.makeText(context, R.string.wallpaper_open_failed, Toast.LENGTH_SHORT).show()
    }
    LaunchedEffect(saved) {
        val id = saved.photoId ?: return@LaunchedEffect
        photo = withContext(Dispatchers.IO) { store.load(id, 1) }
        if (photo == null) {
            draft = DeviceWallpaper()
            openFailed()
        }
        loading = false
    }
    val picker = rememberLauncherForActivityResult(PickVisualMedia()) { uri ->
        if (uri != null) scope.launch {
            loading = true
            try {
                val (image, tone) = withContext(Dispatchers.IO) { importWallpaper(context.contentResolver, uri) }
                photo = image
                draft = DeviceWallpaper(tone = tone, photoId = UUID.randomUUID())
                recent = null
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (_: Exception) {
                openFailed()
            } finally {
                loading = false
            }
        }
    }
    fun pick() {
        if (loading || saving) return
        try {
            picker.launch(PickVisualMediaRequest(PickVisualMedia.ImageOnly))
        } catch (_: ActivityNotFoundException) {
            openFailed()
        }
    }
    fun select(next: DeviceWallpaper) {
        if (loading || saving) return
        if (draft.photoId != null && next.photoId == null) recent = draft
        draft = next
    }
    fun save() {
        val selection = draft
        val image = photo
        saving = true
        scope.launch {
            try {
                withContext(Dispatchers.IO) { store.save(host.id, selection, image) }
                onDone()
            } catch (_: IOException) {
                saving = false
                Toast.makeText(context, R.string.wallpaper_save_failed, Toast.LENGTH_SHORT).show()
            }
        }
    }
    BackHandler { if (!saving) onBack() }
    Column(Modifier.fillMaxWidth().animateContentSize(), horizontalAlignment = Alignment.CenterHorizontally) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onBack, enabled = !saving, modifier = Modifier.width(68.dp)) {
                Icon(painterResource(R.drawable.ic_arrow_back), stringResource(R.string.action_back), Modifier.size(21.dp))
            }
            Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(stringResource(R.string.wallpaper_title), fontSize = 20.sp,
                    fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
                if (duplicate) OriginHint(host)
                else if (draft.photoId != null) Text(host.name, fontSize = 12.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            TextButton(onClick = ::save, modifier = Modifier.width(68.dp), enabled = !loading && !saving,
                contentPadding = PaddingValues(0.dp), colors = ButtonDefaults.textButtonColors(contentColor = carryAccent)) {
                Text(stringResource(R.string.wallpaper_done), fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
            }
        }
        if (loading) LinearProgressIndicator(Modifier.fillMaxWidth(), color = carryAccent)
        Column(Modifier.verticalScroll(rememberScrollState()).padding(bottom = 30.dp),
            horizontalAlignment = Alignment.CenterHorizontally) {
            val active = photo.takeIf { draft.photoId != null }
            WallpaperStage(draft, active, saving) { transform -> select(draft.copy(crop = transform(draft.crop))) }
            Column(Modifier.fillMaxWidth().padding(horizontal = 18.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                if (active == null) {
                    Text(host.name, fontSize = 18.sp, fontWeight = FontWeight.SemiBold,
                        maxLines = 2, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
                    Spacer(Modifier.height(18.dp))
                } else {
                    Text(stringResource(if (draft.crop.fit) R.string.wallpaper_full else R.string.wallpaper_adjust),
                        fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    CropControls(draft.crop, active.width.toFloat() / active.height) { select(draft.copy(crop = it)) }
                    Spacer(Modifier.height(8.dp))
                }
                WallpaperOptions(draft, recent.takeIf { draft.photoId == null }, photo, ::select, ::pick)
                Text(stringResource(R.string.wallpaper_note), Modifier.padding(top = 12.dp),
                    fontSize = 12.sp, color = MaterialTheme.colorScheme.onSurfaceVariant, textAlign = TextAlign.Center)
            }
        }
    }
}

@Composable
private fun WallpaperStage(
    style: DeviceWallpaper, photo: Bitmap?, saving: Boolean, onCrop: ((WallpaperCrop) -> WallpaperCrop) -> Unit,
) {
    val tone by animateColorAsState(style.tone.color, tween(320), label = "ripples")
    val scale by animateFloatAsState(if (saving) .72f else 1f, tween(320), label = "apply")
    val change by rememberUpdatedState(onCrop)
    var guides by remember { mutableStateOf(false) }
    val gestures = if (photo == null || style.crop.fit) Modifier else Modifier
        .pointerInput(photo) {
            try {
                awaitEachGesture {
                    awaitFirstDown(requireUnconsumed = false)
                    guides = true
                    while (awaitPointerEvent().changes.any { it.pressed }) Unit
                    guides = false
                }
            } finally {
                guides = false
            }
        }.pointerInput(photo) {
            detectTransformGestures { center, pan, zoom, _ ->
                change { crop ->
                    crop.adjust(photo.width.toFloat() / photo.height, crop.zoom * zoom,
                        pan.x / size.width, pan.y / size.height, center.x / size.width - .5f, center.y / size.height - .5f)
                }
            }
        }.pointerInput(photo) { detectTapGestures(onDoubleTap = { change { WallpaperCrop() } }) }
    Box(Modifier.widthIn(max = 394.dp).fillMaxWidth().scale(scale)
        .padding(top = if (photo == null) 18.dp else 5.dp, bottom = if (photo == null) 12.dp else 5.dp),
        contentAlignment = Alignment.Center) {
        Spacer(Modifier.matchParentSize().background(Brush.radialGradient(listOf(tone.copy(.22f), Color.Transparent))))
        DeviceRipples(tone, centered = true)
        Crossfade(style.landscape, animationSpec = tween(300), label = "wallpaper") { scene ->
            Monitor(style.copy(landscape = scene), photo, Modifier.fillMaxWidth(.64f), gestures = gestures, guides = guides)
        }
    }
}
