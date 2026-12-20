package com.winlin926.dshcarry.ui

import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.View
import android.widget.FrameLayout
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.journeyapps.barcodescanner.CaptureActivity
import com.journeyapps.barcodescanner.DecoratedBarcodeView
import com.winlin926.dshcarry.R

/** Full-screen camera shell; permission, cancel and result validation stay in QrScanActivity. */
class DshCaptureActivity : CaptureActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.TRANSPARENT
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.isNavigationBarContrastEnforced = false
        }
        val root = findViewById<View>(R.id.dsh_scanner_root)
        val back = findViewById<View>(R.id.dsh_scanner_back)
        val hint = findViewById<View>(R.id.dsh_scanner_hint)
        val manual = findViewById<View>(R.id.dsh_scanner_manual)
        val viewfinder = findViewfinder(window.decorView)
        fun positionHint() {
            val height = root.height
            if (height <= 0) return
            val params = hint.layoutParams as FrameLayout.LayoutParams
            val frameBottom = viewfinder?.frameBottom() ?: -1f
            val target = if (frameBottom > 0f) (frameBottom + dp(24)).toInt() else (height * 0.40f + dp(142)).toInt()
            if (params.topMargin != target) {
                params.topMargin = target
                hint.layoutParams = params
            }
        }
        root.addOnLayoutChangeListener { _, left, top, right, bottom, oldLeft, oldTop, oldRight, oldBottom ->
            if (right - left != oldRight - oldLeft || bottom - top != oldBottom - oldTop) positionHint()
        }
        ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            (back.layoutParams as FrameLayout.LayoutParams).topMargin = bars.top + dp(12)
            (manual.layoutParams as FrameLayout.LayoutParams).bottomMargin = bars.bottom + dp(34)
            back.requestLayout()
            manual.requestLayout()
            root.post { positionHint() }
            insets
        }
        ViewCompat.requestApplyInsets(root)
        root.postDelayed({ positionHint() }, 350)
        manual.setOnClickListener {
            setResult(RESULT_OK, Intent().putExtra(QrScanActivity.EXTRA_OPEN_MANUAL, true))
            finish()
        }
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

    private fun findViewfinder(view: View): DshViewfinderView? {
        if (view is DshViewfinderView) return view
        if (view is android.view.ViewGroup) {
            for (index in 0 until view.childCount) {
                findViewfinder(view.getChildAt(index))?.let { return it }
            }
        }
        return null
    }

    override fun initializeContent(): DecoratedBarcodeView {
        setContentView(R.layout.dsh_qr_capture)
        val scanner = findViewById<DecoratedBarcodeView>(R.id.dsh_barcode_scanner)
        scanner.statusView?.visibility = View.GONE
        findViewById<View>(R.id.dsh_scanner_back).setOnClickListener { finish() }
        return scanner
    }
}
