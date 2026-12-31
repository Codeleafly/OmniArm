package dev.omnipilot.app.camera

import android.content.Context
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager

/**
 * Zero-dependency Android Camera2 flashlight / torch controller.
 * Allows both manual users and AI agents (camera.torch) to illuminate the
 * external OmniArm workspace in low-light rooms.
 */
class TorchController(context: Context) {
    private val cameraManager = context.getSystemService(Context.CAMERA_SERVICE) as? CameraManager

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
