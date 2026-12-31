package dev.omnipilot.app

import android.Manifest
import android.content.pm.PackageManager
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.ContextCompat
import dev.omnipilot.app.ui.ArmUiState
import dev.omnipilot.app.ui.OmniArmHomeScreen
import dev.omnipilot.app.ui.OmniPilotTheme
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.IOException
import java.util.concurrent.TimeUnit

class MainActivity : ComponentActivity() {
    private var uiState by mutableStateOf(ArmUiState())

    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(2, TimeUnit.SECONDS)
        .readTimeout(2, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .build()

    private val cameraPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted ->
        uiState = uiState.copy(cameraGranted = granted)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        refreshCameraPermission()

        setContent {
            OmniPilotTheme {
                OmniArmHomeScreen(
                    state = uiState,
                    onUrlChange = { url -> uiState = uiState.copy(esp32Url = url.trim()) },
                    onJointChange = { joint, value ->
                        val v = value.toInt()
                        uiState = when (joint) {
                            "base" -> uiState.copy(base = value)
                            "shoulder" -> uiState.copy(shoulder = value)
                            "elbow" -> uiState.copy(elbow = value)
                            "claw" -> uiState.copy(claw = value)
                            else -> uiState
                        }
                        sendArmGet("/api/move?$joint=$v&interrupt=1", "Moved $joint -> $v°")
                    },
                    onRequestCamera = {
                        cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                    },
                    onInterrupt = {
                        sendArmGet("/api/interrupt", "Interrupted active motion")
                    },
                    onEstopEngage = {
                        uiState = uiState.copy(estop = true)
                        sendArmGet("/api/estop?action=engage", "E-STOP engaged!")
                    },
                    onEstopClear = {
                        uiState = uiState.copy(estop = false)
                        sendArmGet("/api/estop?action=clear", "E-STOP cleared — ready")
                    },
                    onHome = {
                        uiState = uiState.copy(base = 90f, shoulder = 90f, elbow = 90f, claw = 90f)
                        sendArmGet("/api/home", "Moving to HOME 90°")
                    },
                    onDemoPickDrop = {
                        sendArmGet("/api/demo", "Running Pick & Drop sequence")
                    },
                )
            }
        }
    }

    override fun onResume() {
        super.onResume()
        refreshCameraPermission()
    }

    private fun refreshCameraPermission() {
        val granted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.CAMERA,
        ) == PackageManager.PERMISSION_GRANTED
        uiState = uiState.copy(cameraGranted = granted)
    }

    /**
     * Strict endpoint validation: allows HTTPS anywhere, or HTTP strictly to ESP32 AP / loopback.
     * Prevents SSRF, cleartext leaks, and URL/CRLF injection.
     */
    private fun validateEndpoint(rawBase: String, pathAndQuery: String): String? {
        if (rawBase.contains('\n') || rawBase.contains('\r') || rawBase.contains(' ')) return null
        val parsed = rawBase.trimEnd('/').toHttpUrlOrNull() ?: return null
        val isLocalHttp = parsed.scheme == "http" && (
            parsed.host == "192.168.4.1" ||
                parsed.host == "127.0.0.1" ||
                parsed.host == "localhost"
            )
        if (parsed.scheme != "https" && !isLocalHttp) return null
        return "$parsed$pathAndQuery".replace("//api/", "/api/")
    }

    private fun sendArmGet(path: String, okLabel: String) {
        val safeUrl = validateEndpoint(uiState.esp32Url, path)
        if (safeUrl == null) {
            uiState = uiState.copy(
                statusText = "Blocked unsafe URL. Use http://192.168.4.1, localhost, or https://",
            )
            return
        }
        val req = Request.Builder()
            .url(safeUrl)
            .header("X-OmniArm-Client", "android-${BuildConfig.VERSION_NAME}")
            .get()
            .build()
        httpClient.newCall(req).enqueue(object : okhttp3.Callback {
            override fun onFailure(call: okhttp3.Call, e: IOException) {
                runOnUiThread {
                    uiState = uiState.copy(statusText = "ESP32 unreachable (${e.message ?: "offline"})")
                }
            }

            override fun onResponse(call: okhttp3.Call, response: okhttp3.Response) {
                response.close()
                runOnUiThread {
                    uiState = uiState.copy(statusText = if (response.isSuccessful) okLabel else "HTTP ${response.code}")
                }
            }
        })
    }
}
