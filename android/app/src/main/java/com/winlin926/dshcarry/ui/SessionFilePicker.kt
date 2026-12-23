package com.winlin926.dshcarry.ui

import android.Manifest
import android.app.Activity.RESULT_CANCELED
import android.app.Activity.RESULT_OK
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.MediaStore
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.FileProvider
import com.winlin926.dshcarry.R
import java.io.File

/** Register before STARTED and route both document and camera results back to the same session. */
internal class SessionFilePicker(
    private val activity: ComponentActivity,
    private val deliver: (Int, Intent?) -> Unit,
) {
    private var cameraFile: File? = null
    private val cameraLauncher = activity.registerForActivityResult(ActivityResultContracts.TakePicture()) { saved ->
        val photo = cameraFile
        cameraFile = null
        if (saved && photo != null && photo.length() > 0) {
            deliver(RESULT_OK, Intent().setData(Uri.fromFile(photo)))
        } else {
            photo?.delete()
            deliver(RESULT_CANCELED, null)
        }
    }
    private val cameraPermission = activity.registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (!granted || !takePhoto()) deliver(RESULT_CANCELED, null)
    }

    private fun takePhoto(): Boolean = try {
        val dir = File(activity.cacheDir, "picked-files/camera").apply { mkdirs() }
        val photo = File.createTempFile("IMG_", ".jpg", dir)
        cameraFile = photo
        cameraLauncher.launch(FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", photo))
        true
    } catch (_: Exception) {
        cameraFile?.delete()
        cameraFile = null
        Toast.makeText(activity, R.string.session_toast_no_app_found, Toast.LENGTH_SHORT).show()
        false
    }

    private val fileChooserLauncher = activity.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        deliver(result.resultCode, result.data)
    }

    fun launch(intent: Intent): Boolean = try {
        if (intent.action == MediaStore.ACTION_IMAGE_CAPTURE) {
            if (activity.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) takePhoto()
            else {
                cameraPermission.launch(Manifest.permission.CAMERA)
                true
            }
        } else {
            fileChooserLauncher.launch(intent)
            true
        }
    } catch (_: Exception) {
        false
    }
}
