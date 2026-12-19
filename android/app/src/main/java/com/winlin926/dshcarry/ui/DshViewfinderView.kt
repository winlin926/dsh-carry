package com.winlin926.dshcarry.ui

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Shader
import android.util.AttributeSet
import com.journeyapps.barcodescanner.ViewfinderView
import com.winlin926.dshcarry.R

/**
 * Warm DSH Carry viewfinder: rounded mask, terracotta corner brackets and a soft scan line.
 * Geometry still comes from the library's camera framing rect so decoding stays unchanged.
 */
class DshViewfinderView(context: Context, attrs: AttributeSet) : ViewfinderView(context, attrs) {
    private val density = resources.displayMetrics.density
    private val radius = 22f * density
    private val frameF = RectF()
    private val maskPath = Path()
    private val maskColor = context.getColor(R.color.scanner_mask)
    private val accentColor = context.getColor(R.color.scanner_accent)
    private val softAccentColor = context.getColor(R.color.scanner_accent_soft)

    private val maskPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.FILL
        color = maskColor
    }
    private val framePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
        strokeWidth = 1.5f * density
        color = softAccentColor
    }
    private val bracketPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeJoin = Paint.Join.ROUND
        strokeWidth = 4f * density
        color = accentColor
    }
    private val scanPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeWidth = 2f * density
    }
    private var gradient: LinearGradient? = null
    private var gradientLeft = Int.MIN_VALUE
    private var gradientTop = Int.MIN_VALUE
    private var gradientRight = Int.MIN_VALUE
    private var gradientBottom = Int.MIN_VALUE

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

        canvas.drawRoundRect(frameF, radius, radius, framePaint)

        val bracket = 24f * density
        val left = frameF.left
        val top = frameF.top
        val right = frameF.right
        val bottom = frameF.bottom
        canvas.drawLine(left, top + bracket, left, top, bracketPaint)
        canvas.drawLine(left, top, left + bracket, top, bracketPaint)
        canvas.drawLine(right - bracket, top, right, top, bracketPaint)
        canvas.drawLine(right, top, right, top + bracket, bracketPaint)
        canvas.drawLine(left, bottom - bracket, left, bottom, bracketPaint)
        canvas.drawLine(left, bottom, left + bracket, bottom, bracketPaint)
        canvas.drawLine(right - bracket, bottom, right, bottom, bracketPaint)
        canvas.drawLine(right, bottom, right, bottom - bracket, bracketPaint)

        if (gradient == null || gradientLeft != frame.left || gradientTop != frame.top ||
            gradientRight != frame.right || gradientBottom != frame.bottom
        ) {
            val inset = 14f * density
            val centerY = frameF.centerY()
            gradient = LinearGradient(
                left + inset,
                centerY,
                right - inset,
                centerY,
                intArrayOf(Color.TRANSPARENT, accentColor, Color.TRANSPARENT),
                floatArrayOf(0f, 0.5f, 1f),
                Shader.TileMode.CLAMP,
            )
            gradientLeft = frame.left
            gradientTop = frame.top
            gradientRight = frame.right
            gradientBottom = frame.bottom
        }
        val inset = 14f * density
        val centerY = frameF.centerY()
        scanPaint.shader = gradient
        canvas.drawLine(left + inset, centerY, right - inset, centerY, scanPaint)
        scanPaint.shader = null
    }
}
