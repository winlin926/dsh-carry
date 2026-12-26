package com.winlin926.dshcarry.ui

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Shader
import android.os.SystemClock
import android.util.AttributeSet
import com.journeyapps.barcodescanner.ViewfinderView
import com.winlin926.dshcarry.R

/**
 * Immersive DSH Carry viewfinder: dark rounded mask, four slim terracotta corner arcs and a breathing scan wave.
 * Geometry still comes from the library's camera framing rect so decoding stays unchanged.
 */
class DshViewfinderView(context: Context, attrs: AttributeSet) : ViewfinderView(context, attrs) {
    private val density = resources.displayMetrics.density
    private val radius = 26f * density
    private val frameF = RectF()
    private val clipPath = Path()
    private val maskPath = Path()
    private val scannerMaskColor = context.getColor(R.color.scanner_mask)
    private val accentColor = context.getColor(R.color.scanner_accent)
    private val waveLineColor = Color.rgb(240, 147, 117)

    private val maskPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = scannerMaskColor
    }
    private val cornerPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 3.5f * density
        strokeCap = Paint.Cap.BUTT
        color = accentColor
    }
    private val wavePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    private val waveLinePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeWidth = 2f * density
        strokeCap = Paint.Cap.BUTT
    }
    private val arcRect = RectF()

    /** Bottom edge of the live framing rect in view pixels, or -1 before the first layout. */
    fun frameBottom(): Float = framingRect?.bottom?.toFloat() ?: -1f

    override fun onDraw(canvas: Canvas) {
        refreshSizes()
        val frame = framingRect ?: return
        if (previewSize == null || frame.isEmpty || width <= 0 || height <= 0) return
        frameF.set(frame)

        maskPath.rewind()
        maskPath.fillType = Path.FillType.EVEN_ODD
        maskPath.addRect(0f, 0f, width.toFloat(), height.toFloat(), Path.Direction.CW)
        maskPath.addRoundRect(frameF, radius, radius, Path.Direction.CW)
        canvas.drawPath(maskPath, maskPaint)

        drawCorners(canvas)
        drawScanWave(canvas)
        postInvalidateOnAnimation()
    }

    private fun drawCorners(canvas: Canvas) {
        val left = frameF.left
        val top = frameF.top
        val right = frameF.right
        val bottom = frameF.bottom
        val r = 22f * density
        val length = 30f * density

        arcRect.set(left, top, left + 2 * r, top + 2 * r)
        canvas.drawArc(arcRect, 180f, 90f, false, cornerPaint)
        canvas.drawLine(left + r, top, left + length, top, cornerPaint)
        canvas.drawLine(left, top + r, left, top + length, cornerPaint)

        arcRect.set(right - 2 * r, top, right, top + 2 * r)
        canvas.drawArc(arcRect, 270f, 90f, false, cornerPaint)
        canvas.drawLine(right - r, top, right - length, top, cornerPaint)
        canvas.drawLine(right, top + r, right, top + length, cornerPaint)

        arcRect.set(right - 2 * r, bottom - 2 * r, right, bottom)
        canvas.drawArc(arcRect, 0f, 90f, false, cornerPaint)
        canvas.drawLine(right, bottom - r, right, bottom - length, cornerPaint)
        canvas.drawLine(right - r, bottom, right - length, bottom, cornerPaint)

        arcRect.set(left, bottom - 2 * r, left + 2 * r, bottom)
        canvas.drawArc(arcRect, 90f, 90f, false, cornerPaint)
        canvas.drawLine(left + r, bottom, left + length, bottom, cornerPaint)
        canvas.drawLine(left, bottom - r, left, bottom - length, cornerPaint)
    }

    private fun drawScanWave(canvas: Canvas) {
        val waveHeight = 44f * density
        val startTop = frameF.top + 8f * density
        val endTop = (frameF.bottom - waveHeight - 10f * density).coerceAtLeast(startTop)
        val phase = (SystemClock.uptimeMillis() % 2400L) / 2400f
        val top = startTop + (endTop - startTop) * phase
        val alpha = when {
            phase < 0.15f -> 0.2f + 0.8f * (phase / 0.15f)
            phase < 0.85f -> 1f
            else -> 1f - 0.85f * ((phase - 0.85f) / 0.15f)
        }.coerceIn(0f, 1f)
        val inset = 12f * density
        val left = frameF.left + inset
        val right = frameF.right - inset
        val bottom = top + waveHeight
        clipPath.rewind()
        clipPath.addRoundRect(frameF, radius, radius, Path.Direction.CW)
        canvas.save()
        canvas.clipPath(clipPath)
        wavePaint.shader = LinearGradient(
            left,
            top,
            left,
            bottom,
            intArrayOf(
                Color.argb(0, 217, 119, 87),
                Color.argb((0.22f * alpha * 255).toInt(), 217, 119, 87),
                Color.argb((0.85f * alpha * 255).toInt(), 217, 119, 87),
            ),
            floatArrayOf(0f, 0.82f, 1f),
            Shader.TileMode.CLAMP,
        )
        canvas.drawRect(left, top, right, bottom, wavePaint)
        wavePaint.shader = null
        waveLinePaint.color = Color.argb((alpha * 255).toInt(), 240, 147, 117)
        canvas.drawLine(left, bottom, right, bottom, waveLinePaint)
        canvas.restore()
    }
}
