package dev.omniarm.app.camera

import android.content.Context
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.os.Handler
import android.os.Looper

/**
 * Zero-dependency Android Camera2 flashlight / torch controller.
 * Allows both manual users and future AI agents (camera.torch) to illuminate the
 * external OmniArm workspace in low-light rooms, while staying synced with
 * Android Quick Settings via [CameraManager.TorchCallback].
 */
class TorchController(context: Context) {
    private val cameraManager = context.getSystemService(Context.CAMERA_SERVICE) as? CameraManager
    private var torchCallback: CameraManager.TorchCallback? = null
    private var watchedCameraId: String? = null

    private fun findFlashCameraId(): String? {
        val manager = cameraManager ?: return null
        return runCatching {
            manager.cameraIdList.firstOrNull { id ->
                val chars = manager.getCameraCharacteristics(id)
                val hasFlash = chars.get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true
                val isBack = chars.get(CameraCharacteristics.LENS_FACING) == CameraCharacteristics.LENS_FACING_BACK
                hasFlash && isBack
            } ?: manager.cameraIdList.firstOrNull { id ->
                manager.getCameraCharacteristics(id).get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true
            }
        }.getOrNull()
    }

    fun hasFlashlight(): Boolean = findFlashCameraId() != null

    fun registerTorchCallback(onTorchChanged: (Boolean) -> Unit) {
        val manager = cameraManager ?: return
        val flashId = findFlashCameraId() ?: return
        unregisterTorchCallback()
        watchedCameraId = flashId
        val cb = object : CameraManager.TorchCallback() {
            override fun onTorchModeChanged(cameraId: String, enabled: Boolean) {
                if (cameraId == watchedCameraId) {
                    onTorchChanged(enabled)
                }
            }

            override fun onTorchModeUnavailable(cameraId: String) {
                if (cameraId == watchedCameraId) {
                    onTorchChanged(false)
                }
            }
        }
        torchCallback = cb
        runCatching {
            manager.registerTorchCallback(cb, Handler(Looper.getMainLooper()))
        }
    }

    fun unregisterTorchCallback() {
        val manager = cameraManager ?: return
        val cb = torchCallback ?: return
        torchCallback = null
        watchedCameraId = null
        runCatching { manager.unregisterTorchCallback(cb) }
    }

    fun setTorch(enabled: Boolean): Result<Boolean> {
        val manager = cameraManager
            ?: return Result.failure(IllegalStateException("CameraManager unavailable"))
        val cameraId = findFlashCameraId()
            ?: return Result.failure(IllegalStateException("No flashlight available on this device"))
        return runCatching {
            manager.setTorchMode(cameraId, enabled)
            enabled
        }
    }
}
