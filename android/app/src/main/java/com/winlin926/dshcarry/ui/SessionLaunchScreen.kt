package com.winlin926.dshcarry.ui

import android.os.SystemClock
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
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.TransformOrigin
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntSize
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
    const val FAST_PATH_MS = 620L
    const val FIRST_RUN_SPIN_MS = 1_500L
    const val PROGRESS_REVEAL_MS = 360L
    const val FIRST_RUN_REVEAL_MS = 1_150L
    const val STALL_TIMEOUT_MS = 6_000L
    const val SLOW_HINT_MS = 3_500L
    // First-packet Wi-Fi power-save latency can be several hundred ms. The probe starts in
    // onCreate on an IO thread, so a 1s budget is covered by first-frame + Gecko initialization.
    const val LAN_PROBE_TIMEOUT_MS = 1_000L
    const val READY_HOLD_MS = 180L
    const val FLIGHT_MS = 560L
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

    fun caption(state: SessionBootState?, chinese: Boolean, stalled: Boolean): String {
        if (stalled || state?.stage == BootStage.FAILED) {
            if (state?.stage == BootStage.FAILED) {
                return if (chinese) "启动失败，请重试" else "Startup failed. Try again."
            }
            val counts = countsText(state)
            return if (chinese) "连接耗时较长$counts" else "Taking longer than expected$counts"
        }
        return when (state?.stage) {
            null, BootStage.CONNECTING -> if (chinese) "正在连接电脑…" else "Connecting to computer…"
            BootStage.DOWNLOADING -> if (chinese) "正在下载界面…" else "Downloading interface…"
            BootStage.UPDATING -> {
                val counts = countsText(state)
                if (chinese) "正在初始化插件$counts" else "Initializing plugins$counts"
            }
            BootStage.OPENING -> if (chinese) "正在接管工作区…" else "Taking over workspace…"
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

    private fun countsText(state: SessionBootState?): String {
        val done = state?.done ?: return ""
        val total = state?.total ?: return ""
        return " · $done / $total"
    }
}

private data class LaunchPalette(
    val background: Brush,
    val textPrimary: Color,
    val textSecondary: Color,
    val textMuted: Color,
    val track: Color,
    val dot: Color,
    val done: Color,
    val stalled: Color,
    val card: Color,
    val cardBorder: Color,
    val surface: Color,
    val scrim: Color,
    val homeIndicator: Color,
    val ripple: Color,
    val glow: Color,
    val primaryButton: Color,
)

@Composable
private fun launchPalette(dark: Boolean): LaunchPalette {
    return if (dark) {
        LaunchPalette(
            background = Brush.radialGradient(listOf(Color(0xFF102347), Color(0xFF0A162D), Color(0xFF070F1F))),
            textPrimary = Color(0xFFF1F7FF),
            textSecondary = Color(0xFF92AED8),
            textMuted = Color(0xFF627DA8),
            track = Color(0xFF00D0FE).copy(alpha = 0.14f),
            dot = Color(0xFF00D0FE),
            done = Color(0xFF10B981),
            stalled = Color(0xFFF59E0B),
            card = Color(0xFF0F1D38),
            cardBorder = Color(0xFF94C5FF).copy(alpha = 0.11f),
            surface = Color(0xFF081122),
            scrim = Color(0xFF02060F).copy(alpha = 0.62f),
            homeIndicator = Color(0xFFF1F7FF).copy(alpha = 0.26f),
            ripple = Color(0xFF00D0FE),
            glow = Color(0xFF00D0FE).copy(alpha = 0.22f),
            primaryButton = Color(0xFF00C4FA),
        )
    } else {
        LaunchPalette(
            background = Brush.radialGradient(listOf(Color(0xFFFFFFFF), Color(0xFFF8FBFF), Color(0xFFEEF6FF))),
            textPrimary = Color(0xFF0F1F44),
            textSecondary = Color(0xFF52678D),
            textMuted = Color(0xFF8597B6),
            track = Color(0xFF0E9CE4).copy(alpha = 0.12f),
            dot = Color(0xFF00C4FA),
            done = Color(0xFF10B981),
            stalled = Color(0xFFF59E0B),
            card = Color(0xFFFFFFFF),
            cardBorder = Color(0xFF0F1F44).copy(alpha = 0.07f),
            surface = Color(0xFFF6F9FD),
            scrim = Color(0xFF0A1224).copy(alpha = 0.34f),
            homeIndicator = Color(0xFF0F1F44).copy(alpha = 0.20f),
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
    onTransitionStart: () -> Unit = {},
    onFinished: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val dark = isSystemInDarkTheme()
    val palette = launchPalette(dark)
    val localDensity = LocalDensity.current
    val statusTopPx = WindowInsets.statusBars.getTop(localDensity)
    val targetCenter = Offset(with(localDensity) { 42.dp.toPx() }, statusTopPx + with(localDensity) { 34.dp.toPx() })
    val targetScale = (30f * 0.78f) / 160f
    val startedAt = remember { SystemClock.elapsedRealtime() }
    val latestStage = rememberUpdatedState(bootState?.stage)

    var logoCenter by remember { mutableStateOf(Offset.Zero) }
    var progressVisible by remember { mutableStateOf(false) }
    var targetProgress by remember { mutableStateOf(0f) }
    var flying by remember { mutableStateOf(false) }
    var showHostSheet by remember { mutableStateOf(false) }

    val wake = remember { Animatable(if (firstRun) 1f else 0f) }
    val spin = remember { Animatable(0f) }
    val arc1Reveal = remember { Animatable(0f) }
    val arc2Reveal = remember { Animatable(0f) }
    val glowBloom = remember { Animatable(0f) }
    val ringReveal = remember { Animatable(0f) }
    val lockupReveal = remember { Animatable(0f) }
    val tagEnReveal = remember { Animatable(0f) }
    val tagZhReveal = remember { Animatable(0f) }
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
    val breath = if (breathStarted) breathingValue(motionClock, breathDelayMs, motionEasing) else 0f
    val pulse2 = if (arc2PulseStarted) breathingValue(motionClock, arc2DelayMs, motionEasing) else 0f

    val animatedProgress by animateFloatAsState(
        targetValue = targetProgress,
        animationSpec = tween(durationMillis = 180, easing = LinearEasing),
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
            launch { delay(1_140); tagEnReveal.animateTo(1f, tween(460, easing = LinearEasing)) }
            launch { delay(1_260); tagZhReveal.animateTo(1f, tween(460, easing = LinearEasing)) }
            spin.animateTo(1f, tween(SessionLaunchPolicy.FIRST_RUN_SPIN_MS.toInt(), easing = CubicBezierEasing(0.22f, 0.88f, 0.26f, 1f)))
        } else {
            spin.snapTo(0f)
            wake.snapTo(0f)
            launch { delay(160); arc1Reveal.animateTo(1f, tween(450, easing = CubicBezierEasing(0.22f, 1f, 0.36f, 1f))) }
            launch { delay(280); arc2Reveal.animateTo(1f, tween(480, easing = CubicBezierEasing(0.22f, 1f, 0.36f, 1f))) }
            launch { glowBloom.animateTo(1f, tween(700, easing = FastOutSlowInEasing)) }
            launch { delay(250); ringReveal.animateTo(1f, tween(550, easing = LinearEasing)) }
            launch { delay(120); lockupReveal.animateTo(1f, tween(480, easing = CubicBezierEasing(0.22f, 1f, 0.36f, 1f))) }
            launch { delay(220); tagEnReveal.animateTo(1f, tween(450, easing = LinearEasing)) }
            launch { delay(300); tagZhReveal.animateTo(1f, tween(450, easing = LinearEasing)) }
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
        val elapsed = SystemClock.elapsedRealtime() - startedAt
        if (progressVisible) {
            targetProgress = 1f
            delay(if (firstRun) 120L else SessionLaunchPolicy.READY_HOLD_MS)
        } else {
            val minMs = if (firstRun) SessionLaunchPolicy.FIRST_RUN_SPIN_MS else SessionLaunchPolicy.FAST_PATH_MS
            if (elapsed < minMs) delay(minMs - elapsed)
        }
        if (flying) return@LaunchedEffect
        flying = true
        onTransitionStart()
        coroutineScope {
            launch { backdropAlpha.animateTo(0f, tween(450, easing = CubicBezierEasing(0.22f, 1f, 0.36f, 1f))) }
            launch { flightUiAlpha.animateTo(0f, tween(240, easing = LinearEasing)) }
            flightProgress.animateTo(1f, tween(560, easing = CubicBezierEasing(0.22f, 1f, 0.36f, 1f)))
        }
        delay(30)
        onFinished()
    }

    val failed = bootState?.stage == BootStage.FAILED
    val stalledVisual = stalled || failed
    val showProgress = progressVisible || stalledVisual
    val recoveryVisible = stalledVisual && !flying
    val caption = SessionLaunchPolicy.caption(bootState, chinese, stalled || failed)
    val dotColor = when {
        failed -> palette.stalled
        stalled -> palette.stalled
        bootState?.stage == BootStage.READY -> palette.done
        else -> palette.dot
    }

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
        )

        Column(
            modifier = Modifier
                .align(Alignment.Center)
                .offset(y = (-30).dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Box(modifier = Modifier.size(176.dp), contentAlignment = Alignment.Center) {
                Box(
                    modifier = Modifier
                        .size(280.dp)
                        .graphicsLayer {
                            val bloom = glowBloom.value
                            val scale = if (breathStarted) 0.93f + 0.21f * breath else 0.75f + 0.20f * bloom
                            scaleX = scale
                            scaleY = scale
                            alpha = (if (breathStarted) 0.72f + 0.28f * breath else 0.78f * bloom) * flightUiAlpha.value
                        }
                        .background(Brush.radialGradient(listOf(palette.glow, Color.Transparent)), CircleShape),
                )
                Box(
                    modifier = Modifier
                        .size(126.dp)
                        .graphicsLayer {
                            val reveal = ringReveal.value
                            val scale = if (breathStarted) 1.06f + 0.38f * breath else 0.92f + 0.14f * reveal
                            scaleX = scale
                            scaleY = scale
                            alpha = (if (breathStarted) 0.16f + 0.26f * breath else 0.16f * reveal) * flightUiAlpha.value
                        }
                        .border(1.5.dp, palette.ripple, CircleShape),
                )
                Box(
                    modifier = Modifier
                        .size(160.dp)
                        .onGloballyPositioned { logoCenter = it.positionInRoot() + Offset(it.size.width / 2f, it.size.height / 2f) }
                        .graphicsLayer {
                            val p = flightProgress.value
                            val dx = targetCenter.x - logoCenter.x
                            val dy = targetCenter.y - logoCenter.y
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
                        modifier = Modifier
                            .size(160.dp)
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
                                val b = breath
                                val scale = wakeScale * (1f + 0.018f * b)
                                scaleX = scale
                                scaleY = scale
                                rotationZ = wakeRotation + 0.9f * b
                                translationY = -4.dp.toPx() * b
                            },
                    )
                    Image(
                        painter = painterResource(R.drawable.ic_dsh_arc1_clean),
                        contentDescription = null,
                        modifier = Modifier
                            .size(160.dp)
                            .graphicsLayer {
                                transformOrigin = TransformOrigin(0.65f, 0.51f)
                                val reveal = arc1Reveal.value
                                val (revScale, revX, revY) = arcRevealTransform(reveal, 0.80f, 1.03f, 1f, -18f, 3f, 0f, 5f, -1f, 0f)
                                alpha = reveal * (0.82f + 0.18f * breath)
                                scaleX = revScale * (0.985f + 0.06f * breath)
                                scaleY = revScale * (0.985f + 0.06f * breath)
                                translationX = (revX + (-2f + 12f * breath)) * localDensity.density
                                translationY = (revY + (0.5f - 2.5f * breath)) * localDensity.density
                            },
                    )
                    Image(
                        painter = painterResource(R.drawable.ic_dsh_arc2_clean),
                        contentDescription = null,
                        modifier = Modifier
                            .size(160.dp)
                            .graphicsLayer {
                                transformOrigin = TransformOrigin(0.665f, 0.51f)
                                val reveal = arc2Reveal.value
                                val (revScale, revX, revY) = arcRevealTransform(reveal, 0.76f, 1.04f, 1f, -24f, 4f, 0f, 7f, -1f, 0f)
                                alpha = reveal * (0.72f + 0.28f * pulse2)
                                scaleX = revScale * (0.975f + 0.095f * pulse2)
                                scaleY = revScale * (0.975f + 0.095f * pulse2)
                                translationX = (revX + (-3f + 19f * pulse2)) * localDensity.density
                                translationY = (revY + (1f - 4f * pulse2)) * localDensity.density
                            },
                    )
                }
            }
            Spacer(Modifier.height(20.dp))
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
                        fontSize = 27.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = (-0.54).sp,
                        color = palette.textPrimary,
                    )
                    Spacer(Modifier.width(6.dp))
                    Text(
                        "Carry",
                        modifier = Modifier.alignByBaseline(),
                        style = TextStyle(
                            brush = Brush.linearGradient(
                                listOf(Color(0xFF00C6FB), Color(0xFF1570CE), Color(0xFF1D4EB8)),
                            ),
                            fontSize = 27.sp,
                            fontWeight = FontWeight.Bold,
                            letterSpacing = (-0.54).sp,
                        ),
                    )
                }
                Spacer(Modifier.height(6.dp))
                Text(
                    "Take your desktop anywhere",
                    modifier = Modifier.graphicsLayer {
                        alpha = tagEnReveal.value * flightUiAlpha.value
                        translationY = (1f - tagEnReveal.value) * 5.dp.toPx()
                    },
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Medium,
                    letterSpacing = 0.2.sp,
                    color = palette.textSecondary,
                )
                Spacer(Modifier.height(2.dp))
                Text(
                    "桌面任务，随身带走",
                    modifier = Modifier.graphicsLayer {
                        alpha = tagZhReveal.value * flightUiAlpha.value
                        translationY = (1f - tagZhReveal.value) * 5.dp.toPx()
                    },
                    fontSize = 12.sp,
                    letterSpacing = 1.7.sp,
                    color = palette.textMuted,
                )
            }
        }

        Column(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .navigationBarsPadding()
                .padding(start = 38.dp, end = 38.dp, bottom = 22.dp)
                .graphicsLayer { alpha = flightUiAlpha.value },
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(11.dp),
        ) {
            AnimatedVisibility(
                visible = showProgress,
                enter = fadeIn(tween(360)) + slideInVertically(tween(400, easing = CubicBezierEasing(0.22f, 1f, 0.36f, 1f))) { it / 2 },
                exit = fadeOut(tween(200)) + slideOutVertically(tween(200)) { it / 2 },
            ) {
                Column(
                    modifier = Modifier.widthIn(max = 210.dp).fillMaxWidth(),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    LaunchProgressTrack(animatedProgress, stalledVisual, palette)
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Box(
                            modifier = Modifier
                                .size(5.5.dp)
                                .background(dotColor, CircleShape),
                        )
                        Text(
                            caption,
                            fontSize = 11.5.sp,
                            fontWeight = FontWeight.Medium,
                            color = palette.textSecondary,
                            textAlign = TextAlign.Center,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            style = TextStyle(fontFeatureSettings = "tnum"),
                        )
                    }
                    AnimatedVisibility(
                        visible = slow && !stalledVisual && !flying,
                        enter = fadeIn(tween(320)) + slideInVertically(tween(320)) { it / 2 },
                        exit = fadeOut(tween(180)),
                    ) {
                        Text(
                            if (chinese) "线路较慢，仍在继续…" else "Slow connection, still trying…",
                            fontSize = 10.5.sp,
                            color = palette.textMuted,
                            textAlign = TextAlign.Center,
                            maxLines = 1,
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
                                label = if (chinese) "切换主机" else "Switch host",
                                primary = false,
                                palette = palette,
                                onClick = { showHostSheet = true },
                            )
                        }
                    }
                }
            }
            Box(
                modifier = Modifier
                    .padding(top = 4.dp)
                    .size(width = 116.dp, height = 4.dp)
                    .clip(CircleShape)
                    .background(palette.homeIndicator),
            )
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
                            .navigationBarsPadding()
                            .padding(start = 18.dp, end = 18.dp, top = 14.dp, bottom = 24.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Box(
                            modifier = Modifier
                                .align(Alignment.CenterHorizontally)
                                .padding(bottom = 6.dp)
                                .size(width = 36.dp, height = 4.dp)
                                .clip(CircleShape)
                                .background(palette.homeIndicator),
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
private fun LaunchProgressTrack(progress: Float, stalled: Boolean, palette: LaunchPalette) {
    Canvas(modifier = Modifier.fillMaxWidth().height(3.dp)) {
        val radius = CornerRadius(size.height / 2f, size.height / 2f)
        drawRoundRect(color = palette.track, cornerRadius = radius)
        val fraction = progress.coerceIn(0f, 1f)
        val width = size.width * fraction
        if (width <= 0f) return@Canvas
        val fill = if (stalled) {
            Brush.horizontalGradient(listOf(Color(0xFFD97706), Color(0xFFF59E0B)), startX = 0f, endX = size.width)
        } else {
            Brush.horizontalGradient(
                listOf(Color(0xFF1D4EB8), Color(0xFF0E9CE4), Color(0xFF00D0FE)),
                startX = 0f,
                endX = size.width,
            )
        }
        drawRoundRect(brush = fill, size = Size(width, size.height), cornerRadius = radius)
        val head = minOf(width, 16.dp.toPx())
        val sheen = Brush.horizontalGradient(
            listOf(Color.Transparent, Color.White.copy(alpha = 0.85f)),
            startX = width - head,
            endX = width,
        )
        drawRoundRect(
            brush = sheen,
            topLeft = Offset(width - head, 0f),
            size = Size(head, size.height),
            cornerRadius = radius,
        )
    }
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
            .height(34.dp)
            .clip(shape)
            .background(background)
            .then(if (primary) Modifier else Modifier.border(1.dp, palette.cardBorder, shape))
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, color = textColor)
    }
}
