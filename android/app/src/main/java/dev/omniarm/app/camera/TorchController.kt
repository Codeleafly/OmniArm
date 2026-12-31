package dev.omniarm.app.camera

import android.content.Context
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraManager
import android.os.Handler
import android.os.Looper
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Zero-dependency Android Camera2 flashlight / torch controller.
 * Allows both manual users and AI agents (camera.torch) to illuminate the
 * external OmniArm workspace in low-light rooms, while staying synced with
 * Android Quick Settings and the Compose UI via [CameraManager.TorchCallback]
 * and [torchState].
 */
class TorchController(context: Context) {
    companion object {
        private val _torchState = MutableStateFlow(false)
        val torchState: StateFlow<Boolean> = _torchState.asStateFlow()

        fun isTorchOn(): Boolean = _torchState.value

        internal fun publishTorchState(enabled: Boolean) {
            _torchState.value = enabled
        }
    }

    private val cameraManager = context.getSystemService(Context.CAMERA_SERVICE) as? CameraManager
    @Volatile
    private var torchCallback: CameraManager.TorchCallback? = null
    @Volatile
    private var watchedCameraId: String? = null

    fun findFlashCameraId(preferFront: Boolean = false): String? {
        val manager = cameraManager ?: return null
        val targetFacing = if (preferFront) {
            CameraCharacteristics.LENS_FACING_FRONT
        } else {
            CameraCharacteristics.LENS_FACING_BACK
        }
        return runCatching {
            manager.cameraIdList.firstOrNull { id ->
                val chars = manager.getCameraCharacteristics(id)
                val hasFlash = chars.get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true
                val matchesFacing = chars.get(CameraCharacteristics.LENS_FACING) == targetFacing
                hasFlash && matchesFacing
            } ?: manager.cameraIdList.firstOrNull { id ->
                manager.getCameraCharacteristics(id).get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true
            }
        }.getOrNull()
    }

    fun hasFlashlight(): Boolean = findFlashCameraId() != null

    fun registerTorchCallback(onTorchChanged: (Boolean) -> Unit = {}) {
        val manager = cameraManager ?: return
        val flashId = findFlashCameraId() ?: return
        unregisterTorchCallback()
        val cb = object : CameraManager.TorchCallback() {
            override fun onTorchModeChanged(cameraId: String, enabled: Boolean) {
                if (cameraId == flashId && watchedCameraId == flashId) {
                    publishTorchState(enabled)
                    onTorchChanged(enabled)
                }
            }

            override fun onTorchModeUnavailable(cameraId: String) {
                if (cameraId == flashId && watchedCameraId == flashId) {
                    publishTorchState(false)
                    onTorchChanged(false)
                }
            }
        }
        runCatching {
            manager.registerTorchCallback(cb, Handler(Looper.getMainLooper()))
        }.onSuccess {
            watchedCameraId = flashId
            torchCallback = cb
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
            publishTorchState(enabled)
            enabled
        }
    }
}
