package dev.omniarm.app.camera

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageFormat
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureFailure
import android.hardware.camera2.CaptureRequest
import android.hardware.camera2.params.OutputConfiguration
import android.hardware.camera2.params.SessionConfiguration
import android.media.ImageReader
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.util.Size
import androidx.core.content.ContextCompat
import dev.omniarm.app.protocol.ErrorCodes
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import java.io.ByteArrayOutputStream
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException
import kotlin.math.roundToInt

class CameraSnapshotException(
    val code: String,
    override val message: String,
) : RuntimeException(message)

data class CameraSnapshotResult(
    val jpegBytes: ByteArray,
    val width: Int,
    val height: Int,
    val camera: String,
    val torchUsed: Boolean,
    val torchRestoredTo: Boolean,
) {
    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is CameraSnapshotResult) return false
        return width == other.width &&
            height == other.height &&
            camera == other.camera &&
            torchUsed == other.torchUsed &&
            torchRestoredTo == other.torchRestoredTo &&
            jpegBytes.contentEquals(other.jpegBytes)
    }

    override fun hashCode(): Int {
        var result = jpegBytes.contentHashCode()
        result = 31 * result + width
        result = 31 * result + height
        result = 31 * result + camera.hashCode()
        result = 31 * result + torchUsed.hashCode()
        result = 31 * result + torchRestoredTo.hashCode()
        return result
    }
}

/**
 * Zero-dependency built-in Android Camera2 one-shot JPEG capture controller.
 * Keeps APK size tiny (< 2 MB) without CameraX/Guava bloat, supports optional
 * back/front lens selection, maxWidth downscaling, JPEG quality compression,
 * and automatic torch illumination during capture (with state restore).
 *
 * Always closes [CameraCaptureSession], [ImageReader], [CameraDevice], and
 * [HandlerThread] in a `finally` block.
 */
class CameraSnapshotController(
    private val context: Context,
    private val torchController: TorchController = TorchController(context),
) {
    companion object {
        private const val CAPTURE_TIMEOUT_MS = 10_000L
        private const val DEFAULT_MAX_WIDTH = 1280
        private const val DEFAULT_QUALITY = 80
        // Serialize Camera2 opens so overlapping UI TEST PHOTO & remote snap never collide.
        private val captureMutex = Mutex()
    }

    fun hasCameraPermission(): Boolean {
        return ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.CAMERA,
        ) == PackageManager.PERMISSION_GRANTED
    }

    private fun selectCameraId(manager: CameraManager, camera: String): Pair<String, Boolean> {
        val wantFront = camera.equals("front", ignoreCase = true)
        val preferredFacing = if (wantFront) {
            CameraCharacteristics.LENS_FACING_FRONT
        } else {
            CameraCharacteristics.LENS_FACING_BACK
        }
        val ids = manager.cameraIdList
        if (ids.isEmpty()) {
            throw CameraSnapshotException(ErrorCodes.ERR_UNSUPPORTED, "No cameras found on this device.")
        }
        val picked = ids.firstOrNull { id ->
            manager.getCameraCharacteristics(id).get(CameraCharacteristics.LENS_FACING) == preferredFacing
        } ?: ids.first()
        val hasFlash = manager.getCameraCharacteristics(picked)
            .get(CameraCharacteristics.FLASH_INFO_AVAILABLE) == true
        return picked to hasFlash
    }

    private fun pickJpegSize(manager: CameraManager, cameraId: String, maxWidth: Int): Size {
        val chars = manager.getCameraCharacteristics(cameraId)
        val map = chars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
        val sizes = map?.getOutputSizes(ImageFormat.JPEG).orEmpty()
        if (sizes.isEmpty()) {
            return Size(640, 480)
        }
        val withinCap = sizes.filter { it.width <= maxWidth }
        return if (withinCap.isNotEmpty()) {
            withinCap.maxByOrNull { it.width.toLong() * it.height.toLong() } ?: sizes.first()
        } else {
            sizes.minByOrNull { it.width.toLong() * it.height.toLong() } ?: sizes.first()
        }
    }

    private fun postProcessJpeg(
        rawBytes: ByteArray,
        maxWidth: Int,
        quality: Int,
    ): Triple<ByteArray, Int, Int> {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.size, bounds)
        val srcW = bounds.outWidth
        val srcH = bounds.outHeight
        if (srcW <= 0 || srcH <= 0) {
            throw CameraSnapshotException(ErrorCodes.ERR_INTERNAL, "Failed to decode captured JPEG bounds.")
        }

        // Fast path: already within maxWidth and standard quality requested
        if (srcW <= maxWidth && quality == DEFAULT_QUALITY) {
            return Triple(rawBytes, srcW, srcH)
        }

        var sampleSize = 1
        while (srcW / (sampleSize * 2) >= maxWidth) {
            sampleSize *= 2
        }
        val decoded = BitmapFactory.decodeByteArray(
            rawBytes,
            0,
            rawBytes.size,
            BitmapFactory.Options().apply { inSampleSize = sampleSize },
        ) ?: throw CameraSnapshotException(ErrorCodes.ERR_INTERNAL, "Failed to decode captured JPEG bitmap.")

        val finalBitmap = if (decoded.width > maxWidth) {
            val scale = maxWidth.toFloat() / decoded.width.toFloat()
            val targetH = (decoded.height * scale).roundToInt().coerceAtLeast(1)
            Bitmap.createScaledBitmap(decoded, maxWidth, targetH, true).also { scaled ->
                if (scaled !== decoded) decoded.recycle()
            }
        } else {
            decoded
        }

        val outW = finalBitmap.width
        val outH = finalBitmap.height
        val outStream = ByteArrayOutputStream()
        try {
            finalBitmap.compress(Bitmap.CompressFormat.JPEG, quality.coerceIn(10, 100), outStream)
            return Triple(outStream.toByteArray(), outW, outH)
        } finally {
            finalBitmap.recycle()
        }
    }

    @SuppressLint("MissingPermission")
    suspend fun captureSnapshot(
        camera: String = "back",
        maxWidth: Int = DEFAULT_MAX_WIDTH,
        quality: Int = DEFAULT_QUALITY,
        torch: Boolean? = null,
    ): Result<CameraSnapshotResult> = captureMutex.withLock {
        if (!hasCameraPermission()) {
            return@withLock Result.failure(
                CameraSnapshotException(
                    ErrorCodes.ERR_CAMERA_PERMISSION,
                    "CAMERA permission not granted. Tap GRANT CAMERA in the OmniArm Android app.",
                ),
            )
        }

        val manager = context.getSystemService(Context.CAMERA_SERVICE) as? CameraManager
            ?: return@withLock Result.failure(
                CameraSnapshotException(ErrorCodes.ERR_UNSUPPORTED, "CameraManager unavailable."),
            )

        val safeCamera = if (camera.equals("front", ignoreCase = true)) "front" else "back"
        val safeMaxWidth = maxWidth.coerceIn(160, 1920)
        val safeQuality = quality.coerceIn(10, 100)
        val previousTorch = TorchController.isTorchOn()

        var thread: HandlerThread? = null
        var cameraDevice: CameraDevice? = null
        var captureSession: CameraCaptureSession? = null
        var imageReader: ImageReader? = null
        val torchModeUsed = AtomicBoolean(false)

        try {
            val (cameraId, hasFlash) = selectCameraId(manager, safeCamera)
            val chosenSize = pickJpegSize(manager, cameraId, safeMaxWidth)
            val useTorch = (torch == true) && hasFlash

            // Release standalone torch mode before Camera2 opens the same camera sensor.
            if (previousTorch) {
                torchController.setTorch(false)
            }

            thread = HandlerThread("OmniArmCam2").apply { start() }
            val handler = Handler(thread.looper)

            imageReader = ImageReader.newInstance(chosenSize.width, chosenSize.height, ImageFormat.JPEG, 2)

            val rawJpeg = withTimeoutOrNull(CAPTURE_TIMEOUT_MS) {
                val openedDevice = suspendCancellableCoroutine<CameraDevice> { cont ->
                    val settled = AtomicBoolean(false)
                    manager.openCamera(
                        cameraId,
                        object : CameraDevice.StateCallback() {
                            override fun onOpened(device: CameraDevice) {
                                if (settled.compareAndSet(false, true) && cont.isActive) {
                                    cont.resume(device)
                                } else {
                                    runCatching { device.close() }
                                }
                            }

                            override fun onDisconnected(device: CameraDevice) {
                                runCatching { device.close() }
                                if (settled.compareAndSet(false, true) && cont.isActive) {
                                    cont.resumeWithException(
                                        CameraSnapshotException(ErrorCodes.ERR_DEVICE_OFFLINE, "Camera disconnected."),
                                    )
                                }
                            }

                            override fun onError(device: CameraDevice, error: Int) {
                                runCatching { device.close() }
                                if (settled.compareAndSet(false, true) && cont.isActive) {
                                    cont.resumeWithException(
                                        CameraSnapshotException(
                                            ErrorCodes.ERR_INTERNAL,
                                            "Camera2 open error code=$error",
                                        ),
                                    )
                                }
                            }
                        },
                        handler,
                    )
                }
                cameraDevice = openedDevice

                val surface = imageReader.surface
                val session = suspendCancellableCoroutine<CameraCaptureSession> { cont ->
                    val settled = AtomicBoolean(false)
                    val callback = object : CameraCaptureSession.StateCallback() {
                        override fun onConfigured(s: CameraCaptureSession) {
                            if (settled.compareAndSet(false, true) && cont.isActive) {
                                cont.resume(s)
                            } else {
                                runCatching { s.close() }
                            }
                        }

                        override fun onConfigureFailed(s: CameraCaptureSession) {
                            runCatching { s.close() }
                            if (settled.compareAndSet(false, true) && cont.isActive) {
                                cont.resumeWithException(
                                    CameraSnapshotException(
                                        ErrorCodes.ERR_INTERNAL,
                                        "CameraCaptureSession configure failed.",
                                    ),
                                )
                            }
                        }
                    }

                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        val outputConfig = OutputConfiguration(surface)
                        val sessionConfig = SessionConfiguration(
                            SessionConfiguration.SESSION_REGULAR,
                            listOf(outputConfig),
                            { runnable -> handler.post(runnable) },
                            callback,
                        )
                        openedDevice.createCaptureSession(sessionConfig)
                    } else {
                        @Suppress("DEPRECATION")
                        openedDevice.createCaptureSession(listOf(surface), callback, handler)
                    }
                }
                captureSession = session

                suspendCancellableCoroutine<ByteArray> { cont ->
                    val settled = AtomicBoolean(false)
                    imageReader.setOnImageAvailableListener({ reader ->
                        val image = runCatching { reader.acquireLatestImage() }.getOrNull() ?: return@setOnImageAvailableListener
                        try {
                            if (image.planes.isEmpty()) {
                                if (settled.compareAndSet(false, true) && cont.isActive) {
                                    cont.resumeWithException(
                                        CameraSnapshotException(ErrorCodes.ERR_INTERNAL, "Captured image had no planes."),
                                    )
                                }
                                return@setOnImageAvailableListener
                            }
                            val buffer = image.planes[0].buffer
                            val bytes = ByteArray(buffer.remaining())
                            buffer.get(bytes)
                            if (settled.compareAndSet(false, true) && cont.isActive) {
                                cont.resume(bytes)
                            }
                        } catch (t: Throwable) {
                            if (settled.compareAndSet(false, true) && cont.isActive) {
                                cont.resumeWithException(t)
                            }
                        } finally {
                            image.close()
                        }
                    }, handler)

                    val reqBuilder = openedDevice.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE).apply {
                        addTarget(surface)
                        set(CaptureRequest.CONTROL_MODE, CaptureRequest.CONTROL_MODE_AUTO)
                        set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
                        set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON)
                        set(CaptureRequest.JPEG_QUALITY, safeQuality.toByte())
                        if (useTorch || (torch == null && previousTorch && hasFlash)) {
                            set(CaptureRequest.FLASH_MODE, CaptureRequest.FLASH_MODE_TORCH)
                            torchModeUsed.set(true)
                        } else if (torch == false) {
                            set(CaptureRequest.FLASH_MODE, CaptureRequest.FLASH_MODE_OFF)
                        }
                    }

                    session.capture(
                        reqBuilder.build(),
                        object : CameraCaptureSession.CaptureCallback() {
                            override fun onCaptureFailed(
                                session: CameraCaptureSession,
                                request: CaptureRequest,
                                failure: CaptureFailure,
                            ) {
                                if (settled.compareAndSet(false, true) && cont.isActive) {
                                    cont.resumeWithException(
                                        CameraSnapshotException(
                                            ErrorCodes.ERR_INTERNAL,
                                            "Camera2 capture failed (reason=${failure.reason}).",
                                        ),
                                    )
                                }
                            }
                        },
                        handler,
                    )
                }
            } ?: throw CameraSnapshotException(ErrorCodes.ERR_TIMEOUT, "Camera snapshot timed out after ${CAPTURE_TIMEOUT_MS}ms.")

            val (finalBytes, outW, outH) = postProcessJpeg(rawJpeg, safeMaxWidth, safeQuality)
            return@withLock Result.success(
                CameraSnapshotResult(
                    jpegBytes = finalBytes,
                    width = outW,
                    height = outH,
                    camera = safeCamera,
                    torchUsed = torchModeUsed.get(),
                    torchRestoredTo = previousTorch,
                ),
            )
        } catch (ce: CancellationException) {
            throw ce
        } catch (t: Throwable) {
            return@withLock Result.failure(
                if (t is CameraSnapshotException) t
                else CameraSnapshotException(ErrorCodes.ERR_INTERNAL, t.message ?: "Camera snapshot failed."),
            )
        } finally {
            runCatching { captureSession?.close() }
            runCatching { cameraDevice?.close() }
            runCatching { imageReader?.close() }
            runCatching {
                thread?.quitSafely()
                thread?.join(500)
            }
            if (previousTorch) {
                runCatching { torchController.setTorch(true) }
            } else if (torchModeUsed.get()) {
                runCatching { torchController.setTorch(false) }
            }
        }
    }
}
