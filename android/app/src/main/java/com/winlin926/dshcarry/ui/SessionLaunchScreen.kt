package com.winlin926.dshcarry.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Image
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.BlendMode
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.winlin926.dshcarry.R
import com.winlin926.dshcarry.engine.BootStage
import com.winlin926.dshcarry.engine.SessionBootState
import com.winlin926.dshcarry.model.HostRecord
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Pure timing/progress policy for the production launch experience. */
internal object SessionLaunchPolicy {
    const val FIRST_RUN_SPIN_MS = 1_500L
    const val PROGRESS_REVEAL_MS = 360L
    const val FIRST_RUN_REVEAL_MS = 1_150L
    const val STALL_TIMEOUT_MS = 6_000L
    // Updated plugin batches over slow public/cellular links may run for >12s before the next progress report.
    fun stallTimeoutMs(stage: BootStage?) = if (stage == BootStage.UPDATING) 25_000L else STALL_TIMEOUT_MS

    const val SLOW_HINT_MS = 3_500L
    // First-packet Wi-Fi power-save latency can be several hundred ms. The probe starts in
    // onCreate on an IO thread, so a 1s budget is covered by first-frame + Gecko initialization.
    const val LAN_PROBE_TIMEOUT_MS = 1_000L
    // Short probe budget for cellular+VPN so local proxies (Clash/AdGuard) fall back quickly
    // while remote-LAN VPNs (WireGuard/Tailscale) can still confirm reachability.
    const val VPN_LAN_PROBE_TIMEOUT_MS = 400L
    const val FLIGHT_MS = 180L
    const val LEGACY_HOST_TIMEOUT_MS = 12_000L
    const val ACTIVE_BOOT_TIMEOUT_MS = 45_000L

    /** Strictly monotonic progress mapped from real boot events into the prototype's 3-tier curve. */
    fun progressTarget(state: SessionBootState?, current: Float): Float {
        val raw = when (state?.stage) {
            null, BootStage.CONNECTING -> 0.10f
            BootStage.DOWNLOADING -> 0.28f
            BootStage.UPDATING -> 0.28f + (state.progress ?: 0f).coerceIn(0f, 1f) * 0.58f
            BootStage.OPENING -> 0.86f + (state.progress ?: 0f).coerceIn(0f, 1f) * 0.14f
            BootStage.READY -> 1f
            BootStage.FAILED -> current
        }
        return maxOf(current.coerceIn(0f, 1f), raw.coerceIn(0f, 1f))
    }

    fun tagline(chinese: Boolean) = if (chinese) "桌面任务，随身带走" else "Take your desktop anywhere"

    fun caption(state: SessionBootState?, chinese: Boolean, stalled: Boolean): String {
        if (stalled || state?.stage == BootStage.FAILED) {
            if (state?.stage == BootStage.FAILED) {
                return state.label?.takeIf { it.isNotBlank() } ?: if (chinese) "启动失败，请重试" else "Startup failed. Try again."
            }
            if (state?.stage == BootStage.UPDATING) {
                return if (chinese) "初始化耗时较长" else "Initialization is taking longer"
            }
            return if (chinese) "连接耗时较长" else "Taking longer than expected"
        }
        return when (state?.stage) {
            null, BootStage.CONNECTING -> if (chinese) "正在连接电脑…" else "Connecting to computer…"
            BootStage.DOWNLOADING -> if (chinese) "正在下载界面…" else "Downloading interface…"
            BootStage.UPDATING -> if (chinese) "正在初始化插件" else "Initializing plugins"
            BootStage.OPENING -> if (chinese) "正在打开工作区…" else "Opening workspace…"
            BootStage.READY -> if (chinese) "工作区已就绪" else "Workspace ready"
            BootStage.FAILED -> if (chinese) "启动失败，请重试" else "Startup failed. Try again."
        }
    }

    fun shouldPlaySpinReveal(
        lastSpinDay: String?,
        today: String,
        lastSpinVersionCode: Int,
        currentVersionCode: Int,
        isColdLaunch: Boolean,
        isNewHostLaunch: Boolean,
    ): Boolean = isNewHostLaunch ||
        lastSpinVersionCode != currentVersionCode ||
        (isColdLaunch && lastSpinDay != today)

    fun countsText(state: SessionBootState?): String? {
        if (state?.stage != BootStage.UPDATING || state.done == null || state.total == null) return null
        return "${state.done} / ${state.total}"
    }
}

private data class LaunchPalette(
    val background: Brush,
    val textPrimary: Color,
    val textSecondary: Color,
    val textMuted: Color,
    val track: Color,
    val count: Color,
    val card: Color,
    val cardBorder: Color,
    val surface: Color,
    val scrim: Color,
    val ripple: Color,
    val glow: Color,
    val primaryButton: Color,
)

private fun launchPalette(dark: Boolean): LaunchPalette {
    return if (dark) {
        LaunchPalette(
            background = Brush.radialGradient(listOf(Color(0xFF102347), Color(0xFF0A162D), Color(0xFF070F1F))),
            textPrimary = Color(0xFFF1F7FF),
            textSecondary = Color(0xFF92AED8),
            textMuted = Color(0xFF95AECD),
            track = Color(0xFF00D0FE).copy(alpha = 0.14f),
            count = Color(0xFF68CFFF),
            card = Color(0xFF0F1D38),
            cardBorder = Color(0xFF94C5FF).copy(alpha = 0.11f),
            surface = Color(0xFF081122),
            scrim = Color(0xFF02060F).copy(alpha = 0.62f),
            ripple = Color(0xFF00D0FE),
            glow = Color(0xFF00D0FE).copy(alpha = 0.22f),
            primaryButton = Color(0xFF00C4FA),
        )
    } else {
        LaunchPalette(
            background = Brush.radialGradient(listOf(Color(0xFFFFFFFF), Color(0xFFF8FBFF), Color(0xFFEEF6FF))),
            textPrimary = Color(0xFF0F1F44),
            textSecondary = Color(0xFF52678D),
            textMuted = Color(0xFF576F90),
            track = Color(0xFF0E9CE4).copy(alpha = 0.12f),
            count = Color(0xFF2055B3),
            card = Color(0xFFFFFFFF),
            cardBorder = Color(0xFF0F1F44).copy(alpha = 0.07f),
            surface = Color(0xFFF6F9FD),
            scrim = Color(0xFF0A1224).copy(alpha = 0.34f),
            ripple = Color(0xFF00C4FA),
            glow = Color(0xFF00D0FE).copy(alpha = 0.16f),
            primaryButton = Color(0xFF0E9CE4),
        )
    }
}

@Composable
internal fun SessionLaunchExperience(
    firstRun: Boolean,
    chinese: Boolean,
    bootState: SessionBootState?,
    stalled: Boolean,
    slow: Boolean,
    hosts: List<HostRecord>,
    currentOrigin: String,
    onRetry: () -> Unit,
    onSelectHost: (HostRecord) -> Unit,
    onOpenHostList: () -> Unit,
    modifier: Modifier = Modifier,
    onTransitionStart: () -> Unit = {},
    onFinished: () -> Unit,
) {
    val dark = rememberAppDarkTheme()
    val palette = remember(dark) { launchPalette(dark) }
    val whaleTint = remember(dark) {
        if (dark) ColorFilter.tint(Color(0x3D60C5FF), BlendMode.SrcAtop) else null
    }
    val wordmark = remember(dark) {
        Brush.linearGradient(
            if (dark) listOf(Color(0xFF69DBFF), Color(0xFF659CFF))
            else listOf(Color(0xFF00A8E8), Color(0xFF1570CE), Color(0xFF1D4EB8)),
        )
    }
    val localDensity = LocalDensity.current
    val targetCenter = Offset(with(localDensity) { 42.dp.toPx() }, with(localDensity) { 34.dp.toPx() })
    val latestStage = rememberUpdatedState(bootState?.stage)

    var logoCenter by remember { mutableStateOf(Offset.Zero) }
    var progressVisible by remember { mutableStateOf(false) }
    var targetProgress by remember { mutableFloatStateOf(0f) }
    var flying by remember { mutableStateOf(false) }
    var showHostSheet by remember { mutableStateOf(false) }
    BackHandler(enabled = showHostSheet) { showHostSheet = false }

    val wake = remember { Animatable(if (firstRun) 1f else 0f) }
    val spin = remember { Animatable(0f) }
    val arc1Reveal = remember { Animatable(0f) }
    val arc2Reveal = remember { Animatable(0f) }
    val glowBloom = remember { Animatable(0f) }
    val ringReveal = remember { Animatable(0f) }
    val lockupReveal = remember { Animatable(0f) }
    val tagReveal = remember { Animatable(0f) }
    val backdropAlpha = remember { Animatable(1f) }
    val flightUiAlpha = remember { Animatable(1f) }
    val flightProgress = remember { Animatable(0f) }

    // One continuous 3.0s clock drives every breathing element. CSS delays apply once,
    // never between cycles: no breath-hold at the extremes and the outer arc stays 140ms behind.
    val motionEasing = remember { CubicBezierEasing(0.42f, 0f, 0.58f, 1f) }
    val motion = rememberInfiniteTransition(label = "launch-motion")
    val motionClock by motion.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = tween(durationMillis = 3_000, easing = LinearEasing),
            repeatMode = RepeatMode.Restart,
        ),
        label = "launch-motion-clock",
    )
    val breathDelayMs = if (firstRun) 1_650L else 750L
    val arc2DelayMs = if (firstRun) 1_790L else 890L
    var breathStarted by remember { mutableStateOf(false) }
    var arc2PulseStarted by remember { mutableStateOf(false) }
    LaunchedEffect(firstRun) {
        launch {
            delay(breathDelayMs)
            breathStarted = true
        }
        launch {
            delay(arc2DelayMs)
            arc2PulseStarted = true
        }
    }
    fun breath() = if (breathStarted) breathingValue(motionClock, breathDelayMs, motionEasing) else 0f
    fun pulse2() = if (arc2PulseStarted) breathingValue(motionClock, arc2DelayMs, motionEasing) else 0f

    val animatedProgress by animateFloatAsState(
        targetValue = targetProgress,
        animationSpec = if (flying) tween(100) else spring(stiffness = 650f, visibilityThreshold = 0.0005f),
        label = "launch-progress",
    )

    LaunchedEffect(firstRun) {
        if (firstRun) {
            wake.snapTo(1f)
            spin.snapTo(0f)
            launch { delay(1_060); arc1Reveal.animateTo(1f, tween(480, easing = CubicBezierEasing(0.22f, 1f, 0.36f, 1f))) }
            launch { delay(1_180); arc2Reveal.animateTo(1f, tween(500, easing = CubicBezierEasing(0.22f, 1f, 0.36f, 1f))) }
            launch { glowBloom.animateTo(1f, tween(1_100, easing = LinearEasing)) }
            launch { delay(1_180); ringReveal.animateTo(1f, tween(460, easing = LinearEasing)) }
            launch { delay(980); lockupReveal.animateTo(1f, tween(520, easing = CubicBezierEasing(0.22f, 1f, 0.36f, 1f))) }
            launch { delay(1_140); tagReveal.animateTo(1f, tween(460, easing = LinearEasing)) }
            spin.animateTo(1f, tween(SessionLaunchPolicy.FIRST_RUN_SPIN_MS.toInt(), easing = CubicBezierEasing(0.22f, 0.88f, 0.26f, 1f)))
        } else {
            spin.snapTo(0f)
            wake.snapTo(0f)
            launch { delay(160); arc1Reveal.animateTo(1f, tween(450, easing = CubicBezierEasing(0.22f, 1f, 0.36f, 1f))) }
            launch { delay(280); arc2Reveal.animateTo(1f, tween(480, easing = CubicBezierEasing(0.22f, 1f, 0.36f, 1f))) }
            launch { glowBloom.animateTo(1f, tween(700, easing = FastOutSlowInEasing)) }
            launch { delay(250); ringReveal.animateTo(1f, tween(550, easing = LinearEasing)) }
            launch { delay(120); lockupReveal.animateTo(1f, tween(480, easing = CubicBezierEasing(0.22f, 1f, 0.36f, 1f))) }
            launch { delay(220); tagReveal.animateTo(1f, tween(450, easing = LinearEasing)) }
            wake.animateTo(1f, tween(580, easing = CubicBezierEasing(0.22f, 1f, 0.36f, 1f)))
        }
    }

    LaunchedEffect(bootState) {
        val next = SessionLaunchPolicy.progressTarget(bootState, targetProgress)
        if (next > targetProgress) targetProgress = next
        if (bootState?.stage == BootStage.FAILED) progressVisible = true
    }

    LaunchedEffect(Unit) {
        delay(if (firstRun) SessionLaunchPolicy.FIRST_RUN_REVEAL_MS else SessionLaunchPolicy.PROGRESS_REVEAL_MS)
        val stage = latestStage.value
        if (stage != BootStage.READY && stage != BootStage.FAILED) progressVisible = true
    }

    LaunchedEffect(bootState?.stage) {
        if (bootState?.stage != BootStage.READY || flying) return@LaunchedEffect
        targetProgress = 1f
        flying = true
        onTransitionStart()
        coroutineScope {
            launch { backdropAlpha.animateTo(0f, tween(160, easing = CubicBezierEasing(0.22f, 1f, 0.36f, 1f))) }
            launch { flightUiAlpha.animateTo(0f, tween(120, easing = LinearEasing)) }
            flightProgress.animateTo(1f, tween(SessionLaunchPolicy.FLIGHT_MS.toInt(), easing = CubicBezierEasing(0.22f, 1f, 0.36f, 1f)))
        }
        onFinished()
    }

    val failed = bootState?.stage == BootStage.FAILED
    val stalledVisual = stalled || failed
    val showProgress = progressVisible || stalledVisual
    val recoveryVisible = stalledVisual && !flying
    val caption = SessionLaunchPolicy.caption(bootState, chinese, stalled || failed)
    val counts = SessionLaunchPolicy.countsText(bootState)

    Box(
        modifier = modifier
            .fillMaxSize()
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = {},
            ),
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .graphicsLayer { alpha = backdropAlpha.value }
                .background(palette.background),
        ) {
            LaunchTide(Modifier.align(Alignment.BottomCenter), dark)
        }

        LaunchLayout {
            Box(contentAlignment = Alignment.Center) {
                Box(
                    modifier = Modifier
                        .size(280.dp)
                        .graphicsLayer {
                            val bloom = glowBloom.value
                            val breath = breath()
                            val scale = if (breathStarted) 1.18f + 0.12f * breath else 0.85f + 0.33f * bloom
                            scaleX = scale
                            scaleY = scale
                            alpha = (if (breathStarted) 0.72f + 0.28f * breath else 0.78f * bloom) * flightUiAlpha.value
                        }
                        .background(Brush.radialGradient(listOf(palette.glow, Color.Transparent)), CircleShape),
                )
                repeat(2) { index ->
                    Box(
                        Modifier.fillMaxSize(if (index == 0) 0.74f else 0.94f)
                            .graphicsLayer {
                                val reveal = ringReveal.value
                                val pulse = if (index == 0) breath() else pulse2()
                                val scale = 0.84f + 0.12f * reveal + 0.07f * pulse
                                scaleX = scale
                                scaleY = scale
                                alpha = reveal * (if (index == 0) 0.25f else 0.12f) * flightUiAlpha.value
                            }
                            .border(1.dp, palette.ripple, CircleShape),
                    )
                }
                Box(
                    modifier = Modifier
                        .fillMaxSize(0.9f)
                        .onGloballyPositioned { logoCenter = it.positionInRoot() + Offset(it.size.width / 2f, it.size.height / 2f) }
                        .graphicsLayer {
                            val p = flightProgress.value
                            val dx = targetCenter.x - logoCenter.x
                            val dy = targetCenter.y - logoCenter.y
                            val targetScale = 23.4.dp.toPx() / size.width.coerceAtLeast(1f)
                            translationX = dx * p
                            translationY = dy * p
                            val scale = 1f + (targetScale - 1f) * p
                            scaleX = scale
                            scaleY = scale
                            alpha = 1f - ((p - 0.55f) / 0.45f).coerceIn(0f, 1f)
                        },
                    contentAlignment = Alignment.Center,
                ) {
                    // Whale body: daily wake 0.58s, first-run orb spiral 2.15s, then 3s buoyancy.
                    Image(
                        painter = painterResource(R.drawable.ic_dsh_whale_clean),
                        contentDescription = null,
                        colorFilter = whaleTint,
                        modifier = Modifier
                            .fillMaxSize()
                            .graphicsLayer {
                                val p = if (firstRun) spin.value else wake.value
                                val wakeScale: Float
                                val wakeRotation: Float
                                if (firstRun) {
                                    when {
                                        p <= 0.14f -> {
                                            val u = p / 0.14f
                                            wakeScale = 0.09f + 0.03f * u
                                            wakeRotation = -220f + 22f * u
                                        }
                                        p <= 0.74f -> {
                                            val u = (p - 0.14f) / 0.60f
                                            wakeScale = 0.12f + 0.915f * u
                                            wakeRotation = -198f + 203f * u
                                        }
                                        else -> {
                                            val u = ((p - 0.74f) / 0.26f).coerceIn(0f, 1f)
                                            wakeScale = 1.035f - 0.035f * u
                                            wakeRotation = 5f - 5f * u
                                        }
                                    }
                                } else {
                                    if (p <= 0.45f) {
                                        val u = p / 0.45f
                                        wakeScale = 1f + 0.032f * u
                                        wakeRotation = 3f * u
                                    } else {
                                        val u = ((p - 0.45f) / 0.55f).coerceIn(0f, 1f)
                                        wakeScale = 1.032f - 0.032f * u
                                        wakeRotation = 3f * (1f - u)
                                    }
                                }
                                val b = breath()
                                val scale = wakeScale * (1f + 0.018f * b)
                                scaleX = scale
                                scaleY = scale
                                rotationZ = wakeRotation + 0.9f * b
                                translationY = -2.5.dp.toPx() * b
                            },
                    )
                    Image(
                        painter = painterResource(R.drawable.ic_dsh_arc1_clean),
                        contentDescription = null,
                        modifier = Modifier
                            .fillMaxSize()
                            .graphicsLayer {
                                transformOrigin = TransformOrigin(0.65f, 0.51f)
                                val reveal = arc1Reveal.value
                                val breath = breath()
                                val (revScale, revX, revY) = arcRevealTransform(reveal, 0.80f, 1.03f, 1f, -18f, 3f, 0f, 5f, -1f, 0f)
                                alpha = reveal * (0.82f + 0.18f * breath)
                                scaleX = revScale * (0.985f + 0.06f * breath)
                                scaleY = revScale * (0.985f + 0.06f * breath)
                                translationX = (revX + 3.5f * breath) * localDensity.density
                                translationY = (revY + (0.5f - 2.5f * breath)) * localDensity.density
                            },
                    )
                    Image(
                        painter = painterResource(R.drawable.ic_dsh_arc2_clean),
                        contentDescription = null,
                        modifier = Modifier
                            .fillMaxSize()
                            .graphicsLayer {
                                transformOrigin = TransformOrigin(0.665f, 0.51f)
                                val reveal = arc2Reveal.value
                                val pulse2 = pulse2()
                                val (revScale, revX, revY) = arcRevealTransform(reveal, 0.76f, 1.04f, 1f, -24f, 4f, 0f, 7f, -1f, 0f)
                                alpha = reveal * (0.72f + 0.28f * pulse2)
                                scaleX = revScale * (0.975f + 0.095f * pulse2)
                                scaleY = revScale * (0.975f + 0.095f * pulse2)
                                translationX = (revX + 5f * pulse2) * localDensity.density
                                translationY = (revY + (1f - 4f * pulse2)) * localDensity.density
                            },
                    )
                }
            }
            Column(
                modifier = Modifier.graphicsLayer {
                    alpha = lockupReveal.value * flightUiAlpha.value
                    translationY = (1f - lockupReveal.value) * 10.dp.toPx()
                },
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Row {
                    Text(
                        "DSH",
                        modifier = Modifier.alignByBaseline(),
                        fontSize = 30.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = (-0.54).sp,
                        color = palette.textPrimary,
                    )
                    Spacer(Modifier.width(6.dp))
                    Text(
                        "Carry",
                        modifier = Modifier.alignByBaseline(),
                        style = TextStyle(
                            brush = wordmark,
                            fontSize = 30.sp,
                            fontWeight = FontWeight.Bold,
                            letterSpacing = (-0.54).sp,
                        ),
                    )
                }
                Spacer(Modifier.height(8.dp))
                Text(
                    SessionLaunchPolicy.tagline(chinese),
                    modifier = Modifier.graphicsLayer {
                        alpha = tagReveal.value
                        translationY = (1f - tagReveal.value) * 5.dp.toPx()
                    },
                    fontSize = 14.sp,
                    letterSpacing = if (chinese) 1.6.sp else 0.sp,
                    textAlign = TextAlign.Center,
                    color = palette.textSecondary,
                )
            }
            Box(Modifier.graphicsLayer { alpha = flightUiAlpha.value }) {
                AnimatedVisibility(
                    visible = showProgress,
                    enter = fadeIn(tween(300)) + slideInVertically(tween(340, easing = FastOutSlowInEasing)) { it / 8 },
                    exit = fadeOut(tween(200)) + slideOutVertically(tween(200)) { it / 2 },
                ) {
                    Column(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        LaunchProgressTrack({ animatedProgress }, { motionClock }, stalledVisual, palette.track, dark)
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Text(
                                caption,
                                maxLines = 3,
                                overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f).alignByBaseline(),
                                fontSize = 14.sp,
                                fontWeight = FontWeight.Medium,
                                color = palette.textSecondary,
                            )
                            if (counts != null) {
                                Text(
                                    counts,
                                    modifier = Modifier.alignByBaseline(),
                                    fontSize = 14.sp,
                                    color = palette.count,
                                    fontWeight = FontWeight.Medium,
                                    style = TextStyle(fontFeatureSettings = "tnum"),
                                )
                            }
                        }
                        AnimatedVisibility(
                            visible = slow && !stalledVisual && !flying,
                            enter = fadeIn(tween(320)) + slideInVertically(tween(320)) { it / 2 },
                            exit = fadeOut(tween(180)),
                        ) {
                            Text(
                                if (chinese) "请稍候，仍在加载…" else "Still loading…",
                                fontSize = 12.sp,
                                color = palette.textMuted,
                                textAlign = TextAlign.Center,
                            )
                        }
                        AnimatedVisibility(
                            visible = recoveryVisible,
                            enter = fadeIn(tween(320)) + slideInVertically(tween(350, easing = CubicBezierEasing(0.22f, 1f, 0.36f, 1f))) { it / 2 },
                            exit = fadeOut(tween(180)),
                        ) {
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                LaunchPillButton(
                                    label = if (chinese) "重新连接" else "Reconnect",
                                    primary = true,
                                    palette = palette,
                                    onClick = onRetry,
                                )
                                LaunchPillButton(
                                    label = if (chinese) "切换电脑" else "Switch computer",
                                    primary = false,
                                    palette = palette,
                                    onClick = { if (hosts.size > 1) showHostSheet = true else onOpenHostList() },
                                )
                            }
                        }
                    }
                }
            }
        }

        AnimatedVisibility(
            visible = showHostSheet,
            enter = fadeIn(tween(250)),
            exit = fadeOut(tween(200)),
            modifier = Modifier.fillMaxSize(),
        ) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(palette.scrim)
                    .clickable(
                        interactionSource = remember { MutableInteractionSource() },
                        indication = null,
                        onClick = { showHostSheet = false },
                    ),
                contentAlignment = Alignment.BottomCenter,
            ) {
                AnimatedVisibility(
                    visible = showHostSheet,
                    enter = slideInVertically(tween(340, easing = CubicBezierEasing(0.22f, 1f, 0.36f, 1f))) { it },
                    exit = slideOutVertically(tween(220)) { it },
                ) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(topStart = 26.dp, topEnd = 26.dp))
                            .background(palette.card)
                            .clickable(
                                interactionSource = remember { MutableInteractionSource() },
                                indication = null,
                                onClick = {},
                            )
                            .verticalScroll(rememberScrollState())
                            .padding(start = 18.dp, end = 18.dp, top = 14.dp, bottom = 24.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Box(
                            modifier = Modifier
                                .align(Alignment.CenterHorizontally)
                                .padding(bottom = 6.dp)
                                .size(width = 36.dp, height = 4.dp)
                                .clip(CircleShape)
                                .background(palette.textPrimary.copy(alpha = 0.22f)),
                        )
                        Text(
                            if (chinese) "切换桌面主机" else "Switch computer",
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Bold,
                            color = palette.textPrimary,
                            modifier = Modifier.padding(bottom = 2.dp),
                        )
                        hosts.forEach { host ->
                            val isCurrent = host.origin == currentOrigin
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(14.dp))
                                    .background(palette.surface)
                                    .border(1.dp, if (isCurrent) palette.primaryButton else palette.cardBorder, RoundedCornerShape(14.dp))
                                    .clickable {
                                        showHostSheet = false
                                        onSelectHost(host)
                                    }
                                    .padding(horizontal = 13.dp, vertical = 11.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        host.name,
                                        fontSize = 13.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = palette.textPrimary,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                    Text(
                                        host.origin.removePrefix("https://").removePrefix("http://"),
                                        fontSize = 11.sp,
                                        color = palette.textMuted,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                    )
                                }
                                if (isCurrent) {
                                    Text(
                                        if (chinese) "当前" else "Current",
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = palette.primaryButton,
                                    )
                                }
                            }
                        }
                        Text(
                            if (chinese) "管理全部主机" else "Manage all computers",
                            modifier = Modifier
                                .align(Alignment.CenterHorizontally)
                                .clip(CircleShape)
                                .clickable {
                                    showHostSheet = false
                                    onOpenHostList()
                                }
                                .padding(horizontal = 14.dp, vertical = 9.dp),
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = palette.primaryButton,
                        )
                    }
                }
            }
        }
    }
}

// The activity has already removed the system bars. Measure recovery actions first so the
// waterline can move up on short screens without displacing the brand on normal launches.
@Composable
private fun LaunchLayout(content: @Composable () -> Unit) {
    Layout(content = content, modifier = Modifier.fillMaxSize()) { children, constraints ->
        val width = constraints.maxWidth
        val height = constraints.maxHeight
        val margin = 12.dp.roundToPx()
        val available = (width - 2 * margin).coerceAtLeast(0)
        val trackWidth = (width * 0.65f).toInt().coerceIn(232.dp.roundToPx(), 320.dp.roundToPx())
        // Android scales large sp values nonlinearly. Base the width on the actual label size.
        val footerWidth = maxOf(trackWidth, (16 * 14.sp.toPx()).toInt()).coerceAtMost(available)
        val footer = children[2].measure(Constraints(maxWidth = footerWidth, maxHeight = height))
        val footerTop = minOf((height * 0.79f).toInt() - WakeBaseline.roundToPx(), height - footer.height - margin)
            .coerceAtLeast(0)
        val title = children[1].measure(Constraints(maxWidth = available, maxHeight = footerTop))
        val room = (footerTop - title.height - margin).coerceAtLeast(0)
        val diameter = minOf((width * 0.52f).toInt(), 200.dp.roundToPx(), room)
        val logo = children[0].measure(Constraints.fixed(diameter, diameter))
        val top = ((height * 0.38f).toInt() - diameter / 2).coerceIn(0, room - diameter)
        layout(width, height) {
            logo.place((width - diameter) / 2, top)
            title.place((width - title.width) / 2, top + diameter + margin)
            footer.place((width - footer.width) / 2, footerTop)
        }
    }
}

private fun arcRevealTransform(
    p: Float,
    startScale: Float,
    peakScale: Float,
    endScale: Float,
    startX: Float,
    peakX: Float,
    endX: Float,
    startY: Float,
    peakY: Float,
    endY: Float,
): Triple<Float, Float, Float> {
    return if (p <= 0.65f) {
        val u = (p / 0.65f).coerceIn(0f, 1f)
        Triple(
            startScale + (peakScale - startScale) * u,
            startX + (peakX - startX) * u,
            startY + (peakY - startY) * u,
        )
    } else {
        val u = ((p - 0.65f) / 0.35f).coerceIn(0f, 1f)
        Triple(
            peakScale + (endScale - peakScale) * u,
            peakX + (endX - peakX) * u,
            peakY + (endY - peakY) * u,
        )
    }
}

/** CSS-style 3s breathe cycle: rest → peak → rest with ease-in-out on both halves and no hold. */
internal fun breathingValue(clock: Float, delayMs: Long, easing: CubicBezierEasing): Float {
    val phase = ((clock - delayMs / 3_000f) % 1f + 1f) % 1f
    val triangle = if (phase < 0.5f) phase * 2f else (1f - phase) * 2f
    return easing.transform(triangle)
}

@Composable
private fun LaunchPillButton(
    label: String,
    primary: Boolean,
    palette: LaunchPalette,
    onClick: () -> Unit,
) {
    val shape = CircleShape
    val background = if (primary) palette.primaryButton else palette.card
    val textColor = if (primary) Color.White else palette.textPrimary
    Box(
        modifier = Modifier
            .heightIn(min = 48.dp)
            .clip(shape)
            .background(background)
            .then(if (primary) Modifier else Modifier.border(1.dp, palette.cardBorder, shape))
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, color = textColor, textAlign = TextAlign.Center)
    }
}
