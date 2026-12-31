package dev.omniarm.app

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
import androidx.lifecycle.lifecycleScope
import dev.omniarm.app.camera.TorchController
import dev.omniarm.app.network.DiscoveryClient
import dev.omniarm.app.ui.ArmUiState
import kotlinx.coroutines.launch
import dev.omniarm.app.ui.OmniArmHomeScreen
import dev.omniarm.app.ui.OmniArmTheme
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.IOException
import java.util.concurrent.TimeUnit

class MainActivity : ComponentActivity() {
    private var uiState by mutableStateOf(ArmUiState())
    private lateinit var torchController: TorchController

    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(2, TimeUnit.SECONDS)
        .readTimeout(2, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .build()

    private val jsonParser = Json { ignoreUnknownKeys = true }

    private val cameraPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted ->
        uiState = uiState.copy(cameraGranted = granted)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        torchController = TorchController(this)
        refreshCameraPermission()

        setContent {
            OmniArmTheme {
                OmniArmHomeScreen(
                    state = uiState,
                    onUrlChange = { url -> uiState = uiState.copy(esp32Url = url.trim()) },
                    onTokenChange = { tok -> uiState = uiState.copy(apiToken = tok) },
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
                    onToggleTorch = {
                        val next = !uiState.torchOn
                        torchController.setTorch(next)
                            .onSuccess {
                                uiState = uiState.copy(
                                    torchOn = next,
                                    statusText = if (next) "Flashlight ON (workspace lit)" else "Flashlight OFF",
                                )
                            }
                            .onFailure { err ->
                                uiState = uiState.copy(
                                    statusText = "Flashlight error: ${err.message ?: "unavailable"}",
                                )
                            }
                    },
                    onToggleLed = {
                        val next = !uiState.ledOn
                        uiState = uiState.copy(ledOn = next)
                        sendArmGet("/api/led?on=${if (next) "1" else "0"}", "ESP32 LED D2 ${if (next) "ON" else "OFF"}")
                    },
                    onCenterSeq = {
                        sendArmGet(
                            "/api/center-seq",
                            "1-by-1 90°: BASE(D18) → SHOULDER(D19) → ELBOW(D23) → CLAW(D25)",
                        )
                    },
                    onSweepTest = {
                        sendArmGet("/api/sweep-test", "Running 1-by-1 wiring verification test")
                    },
                    onWaveDemo = {
                        sendArmGet("/api/wave", "Running Wave demo")
                    },
                    onGrip = { gripState ->
                        val target = if (gripState == "open") 40f else 120f
                        uiState = uiState.copy(claw = target)
                        sendArmGet("/api/grip?state=$gripState", "Claw -> $gripState")
                    },
                    onSpeedChange = { level ->
                        uiState = uiState.copy(speedLevel = level)
                        sendArmGet("/api/speed?level=$level", "Speed -> $level")
                    },
                    onRefreshStatus = {
                        sendArmGet("/api/status", "Status updated")
                    },
                    onDiscoverCli = {
                        uiState = uiState.copy(cliServerUrl = "Scanning LAN (UDP 8766)...")
                        lifecycleScope.launch {
                            val found = DiscoveryClient.discoverOnce(3500)
                            uiState = if (found != null) {
                                uiState.copy(
                                    cliServerUrl = "${found.wsUrl} (${found.name})",
                                    statusText = "Found CLI server automatically at ${found.host}",
                                )
                            } else {
                                uiState.copy(
                                    cliServerUrl = "Not found (run: omniarm serve --host 0.0.0.0)",
                                )
                            }
                        }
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

    override fun onDestroy() {
        if (uiState.torchOn) {
            torchController.setTorch(false)
        }
        super.onDestroy()
    }

    private fun refreshCameraPermission() {
        val granted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.CAMERA,
        ) == PackageManager.PERMISSION_GRANTED
        uiState = uiState.copy(cameraGranted = granted)
    }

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
        val builder = Request.Builder()
            .url(safeUrl)
            .header("X-OmniArm-Client", "android-${BuildConfig.VERSION_NAME}")
            .get()
        if (uiState.apiToken.isNotBlank()) {
            builder.header("X-OmniArm-Token", uiState.apiToken.trim())
        }

        httpClient.newCall(builder.build()).enqueue(object : okhttp3.Callback {
            override fun onFailure(call: okhttp3.Call, e: IOException) {
                runOnUiThread {
                    uiState = uiState.copy(statusText = "ESP32 unreachable (${e.message ?: "offline"})")
                }
            }

            override fun onResponse(call: okhttp3.Call, response: okhttp3.Response) {
                val bodyText = response.body?.string().orEmpty()
                val ok = response.isSuccessful
                val code = response.code
                response.close()
                runOnUiThread {
                    if (ok) {
                        val updatedTelemetry = runCatching {
                            val obj = jsonParser.parseToJsonElement(bodyText).jsonObject
                            val angles = obj["angles"]?.jsonObject
                            val b = angles?.get("base")?.jsonPrimitive?.intOrNull ?: 90
                            val s = angles?.get("shoulder")?.jsonPrimitive?.intOrNull ?: 90
                            val e = angles?.get("elbow")?.jsonPrimitive?.intOrNull ?: 90
                            val c = angles?.get("claw")?.jsonPrimitive?.intOrNull ?: 90
                            val q = obj["queuePending"]?.jsonPrimitive?.intOrNull ?: 0
                            val ic = obj["interruptCount"]?.jsonPrimitive?.intOrNull ?: 0
                            "Angles: B$b° S$s° E$e° C$c° | Queue: $q | Int: $ic"
                        }.getOrNull()
                        uiState = uiState.copy(
                            statusText = okLabel,
                            telemetryLine = updatedTelemetry ?: uiState.telemetryLine,
                        )
                    } else {
                        uiState = uiState.copy(statusText = "HTTP $code")
                    }
                }
            }
        })
    }
}
