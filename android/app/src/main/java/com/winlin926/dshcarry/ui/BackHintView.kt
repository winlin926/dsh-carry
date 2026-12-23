package com.winlin926.dshcarry.ui

import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.SystemClock
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.FrameLayout
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat

/** A non-interactive hint owned by the current window, never queued as a system Toast. */
internal class BackHintView(parent: FrameLayout, private val edgeToEdge: Boolean = false) : TextView(parent.context) {
    private fun dp(value: Int) = (value * resources.displayMetrics.density).toInt()
    private val expire = Runnable { visibility = View.GONE }

    init {
        visibility = View.GONE
        accessibilityLiveRegion = View.ACCESSIBILITY_LIVE_REGION_POLITE
        setTextColor(Color.WHITE)
        textSize = 14f
        gravity = Gravity.CENTER
        setPadding(dp(18), dp(10), dp(18), dp(10))
        background = GradientDrawable().apply {
            setColor(0xEE303134.toInt())
            cornerRadius = dp(24).toFloat()
        }
        parent.addView(this, FrameLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT, Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL).apply {
            setMargins(dp(16), 0, dp(16), dp(64))
        })
    }

    fun showHint(message: String, pressedAt: Long) {
        dismiss()
        val remaining = SessionBackPolicy.EXIT_HINT_WINDOW_MS - (SystemClock.elapsedRealtime() - pressedAt)
        if (remaining <= 0) return
        if (edgeToEdge) {
            val bottom = ViewCompat.getRootWindowInsets(this)?.getInsets(WindowInsetsCompat.Type.systemBars())?.bottom ?: 0
            (layoutParams as FrameLayout.LayoutParams).bottomMargin = dp(64) + bottom
        }
        text = message
        visibility = View.VISIBLE
        postDelayed(expire, remaining)
    }

    fun dismiss() {
        if (visibility != View.VISIBLE) return
        removeCallbacks(expire)
        visibility = View.GONE
    }
}
