package com.winlin926.dshcarry.ui

import android.view.View
import com.journeyapps.barcodescanner.CaptureActivity
import com.journeyapps.barcodescanner.DecoratedBarcodeView
import com.winlin926.dshcarry.R

/** Custom-captured scanner shell; permission, cancel and result validation stay in QrScanActivity. */
class DshCaptureActivity : CaptureActivity() {
    override fun initializeContent(): DecoratedBarcodeView {
        setContentView(R.layout.dsh_qr_capture)
        val scanner = findViewById<DecoratedBarcodeView>(R.id.dsh_barcode_scanner)
        scanner.statusView?.visibility = View.GONE
        findViewById<View>(R.id.dsh_scanner_back).setOnClickListener { finish() }
        return scanner
    }
}
