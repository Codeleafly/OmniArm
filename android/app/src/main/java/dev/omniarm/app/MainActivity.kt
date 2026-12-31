package dev.omniarm.app

import android.Manifest
import android.content.Context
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
import dev.omniarm.app.ui.OmniArmHomeScreen
import dev.omniarm.app.ui.OmniArmTheme
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.Call
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

class MainActivity : ComponentActivity() {
    companion object {
        private const val PREFS_NAME = "omniarm_prefs"
        private const val KEY_ESP32_URL = "esp32_url"
        private const val KEY_ALLOW_LAN_HTTP = "allow_lan_http"
        private const val DEFAULT_ESP32_URL = "http://192.168.4.1"
        private const val SLIDER_DEBOUNCE_MS = 50L
    }

    private var uiState by mutableStateOf(ArmUiState())
    private lateinit var torchController: TorchController

    // Debounce + cancel/coalesce slider requests so smooth dragging never floods ESP32 WebServer(80).
    private val sliderJobs = mutableMapOf<String, Job>()
    private val sliderSeq = mutableMapOf<String, Long>()
    private var activeMoveCall: Call? = null
    private val draggingJoints = mutableSetOf<String>()

    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(2, TimeUnit.SECONDS)
        .readTimeout(2, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .build()

    private val emptyPostBody = ByteArray(0).toRequestBody(null)
    private val jsonParser = Json { ignoreUnknownKeys = true }

    private val cameraPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted ->
        uiState = uiState.copy(cameraGranted = granted)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Restore non-sensitive connection preferences (raw X-OmniArm-Token is kept in memory only).
        val prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val savedUrl = prefs.getString(KEY_ESP32_URL, DEFAULT_ESP32_URL) ?: DEFAULT_ESP32_URL
        val savedAllowLan = prefs.getBoolean(KEY_ALLOW_LAN_HTTP, false)
        uiState = uiState.copy(
            esp32Url = savedUrl,
            allowLanHttp = savedAllowLan,
        )

        torchController = TorchController(this)
        torchController.registerTorchCallback { enabled ->
            if (!isFinishing && !isDestroyed) {
                uiState = uiState.copy(torchOn = enabled)
            }
        }
        refreshCameraPermission()

        setContent {
            OmniArmTheme {
                OmniArmHomeScreen(
                    state = uiState,
                    onUrlChange = { raw ->
                        val cleaned = raw.trim()
                        uiState = uiState.copy(esp32Url = cleaned)
                        prefs.edit().putString(KEY_ESP32_URL, cleaned).apply()
                    },
                    onTokenChange = { tok ->
                        uiState = uiState.copy(apiToken = tok)
                    },
                    onAllowLanHttpChange = { enabled ->
                        uiState = uiState.copy(
                            allowLanHttp = enabled,
                            statusText = if (enabled) {
                                "Local LAN HTTP opt-in enabled (OS network_security_config still applies)"
                            } else {
                                "Restricted to http://192.168.4.1, localhost, or https://"
                            },
                        )
                        prefs.edit().putBoolean(KEY_ALLOW_LAN_HTTP, enabled).apply()
                    },
                    onJointChange = { joint, value ->
                        val v = value.toInt()
                        val reqSeq = (sliderSeq[joint] ?: 0L) + 1L
                        sliderSeq[joint] = reqSeq
                        draggingJoints.add(joint)
                        uiState = when (joint) {
                            "base" -> uiState.copy(base = value)
                            "shoulder" -> uiState.copy(shoulder = value)
                            "elbow" -> uiState.copy(elbow = value)
                            "claw" -> uiState.copy(claw = value)
                            else -> uiState
                        }
                        sliderJobs[joint]?.cancel()
                        sliderJobs[joint] = lifecycleScope.launch {
                            delay(SLIDER_DEBOUNCE_MS)
                            activeMoveCall?.cancel()
                            sendArmRequest(
                                method = "POST",
                                path = "/api/move",
                                query = mapOf(joint to v.toString(), "interrupt" to "1"),
                                okLabel = "Moved $joint -> $v°",
                                trackAsMove = true,
                                onFinished = {
                                    if (sliderSeq[joint] == reqSeq) {
                                        draggingJoints.remove(joint)
                                    }
                                },
                            )
                        }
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
                        sendArmRequest(
                            method = "POST",
                            path = "/api/led",
                            query = mapOf("on" to if (next) "1" else "0"),
                            okLabel = "ESP32 LED D2 ${if (next) "ON" else "OFF"}",
                        )
                    },
                    onCenterSeq = {
                        sendArmRequest(
                            method = "POST",
                            path = "/api/center-seq",
                            okLabel = "1-by-1 90°: BASE(D18) → SHOULDER(D19) → ELBOW(D23) → CLAW(D25)",
                        )
                    },
                    onSweepTest = {
                        sendArmRequest(
                            method = "POST",
                            path = "/api/sweep-test",
                            okLabel = "Running 1-by-1 wiring verification test",
                        )
                    },
                    onWaveDemo = {
                        sendArmRequest(
                            method = "POST",
                            path = "/api/wave",
                            okLabel = "Running Wave demo",
                        )
                    },
                    onGrip = { gripState ->
                        sendArmRequest(
                            method = "POST",
                            path = "/api/grip",
                            query = mapOf("state" to gripState),
                            okLabel = "Claw -> $gripState",
                        )
                    },
                    onSpeedChange = { level ->
                        sendArmRequest(
                            method = "POST",
                            path = "/api/speed",
                            query = mapOf("level" to level),
                            okLabel = "Speed -> $level",
                        )
                    },
                    onRefreshStatus = {
                        sendArmRequest(
                            method = "GET",
                            path = "/api/status",
                            okLabel = "Status updated",
                        )
                    },
                    onDiscoverCli = {
                        uiState = uiState.copy(cliServerUrl = "Scanning LAN (UDP 8766)...")
                        lifecycleScope.launch {
                            val found = DiscoveryClient.discoverOnce(3500)
                            if (isFinishing || isDestroyed) return@launch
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
                        sendArmRequest(
                            method = "POST",
                            path = "/api/interrupt",
                            okLabel = "Interrupted active motion",
                        )
                    },
                    onEstopEngage = {
                        sendArmRequest(
                            method = "POST",
                            path = "/api/estop",
                            query = mapOf("action" to "engage"),
                            okLabel = "E-STOP engaged!",
                        )
                    },
                    onEstopClear = {
                        sendArmRequest(
                            method = "POST",
                            path = "/api/estop",
                            query = mapOf("action" to "clear"),
                            okLabel = "E-STOP cleared — ready",
                        )
                    },
                    onHome = {
                        sendArmRequest(
                            method = "POST",
                            path = "/api/home",
                            okLabel = "Moving to HOME 90°",
                        )
                    },
                    onDemoPickDrop = {
                        sendArmRequest(
                            method = "POST",
                            path = "/api/demo",
                            okLabel = "Running Pick & Drop sequence",
                        )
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
        sliderJobs.values.forEach { it.cancel() }
        sliderJobs.clear()
        activeMoveCall?.cancel()
        torchController.unregisterTorchCallback()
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

    private fun isPrivateLanIpv4(host: String): Boolean {
        val parts = host.split('.')
        if (parts.size != 4) return false
        val octets = parts.map { it.toIntOrNull() ?: return false }
        if (octets.any { it !in 0..255 }) return false
        return (octets[0] == 10) ||
            (octets[0] == 192 && octets[1] == 168) ||
            (octets[0] == 172 && octets[1] in 16..31)
    }

    private fun buildSafeUrl(
        rawBase: String,
        path: String,
        query: Map<String, String>,
        allowLanHttp: Boolean,
    ): HttpUrl? {
        if (rawBase.contains('\n') || rawBase.contains('\r') || rawBase.contains(' ')) return null
        val parsed = rawBase.trimEnd('/').toHttpUrlOrNull() ?: return null
        val isDefaultLocalHttp = parsed.scheme == "http" && (
            parsed.host == "192.168.4.1" ||
                parsed.host == "127.0.0.1" ||
                parsed.host == "localhost"
            )
        val isOptInLanHttp = allowLanHttp && parsed.scheme == "http" && isPrivateLanIpv4(parsed.host)
        if (parsed.scheme != "https" && !isDefaultLocalHttp && !isOptInLanHttp) return null

        val builder = parsed.newBuilder()
        path.trimStart('/').split('/').filter { it.isNotEmpty() }.forEach { seg ->
            builder.addPathSegment(seg)
        }
        query.forEach { (k, v) -> builder.addQueryParameter(k, v) }
        return builder.build()
    }

    private fun sendArmRequest(
        method: String,
        path: String,
        query: Map<String, String> = emptyMap(),
        okLabel: String,
        trackAsMove: Boolean = false,
        onFinished: (() -> Unit)? = null,
    ) {
        val safeUrl = buildSafeUrl(uiState.esp32Url, path, query, uiState.allowLanHttp)
        if (safeUrl == null) {
            onFinished?.invoke()
            uiState = uiState.copy(
                statusText = if (uiState.allowLanHttp) {
                    "Blocked unsafe URL. Use https:// or local LAN IP (192.168.x.x / 10.x.x.x)."
                } else {
                    "Blocked unsafe URL. Use http://192.168.4.1, localhost, https://, or enable LAN HTTP opt-in."
                },
            )
            return
        }

        val reqBuilder = Request.Builder()
            .url(safeUrl)
            .header("X-OmniArm-Client", "android-${BuildConfig.VERSION_NAME}")
        if (method == "POST") {
            reqBuilder.post(emptyPostBody)
        } else {
            reqBuilder.get()
        }
        if (uiState.apiToken.isNotBlank()) {
            reqBuilder.header("X-OmniArm-Token", uiState.apiToken.trim())
        }

        val call = httpClient.newCall(reqBuilder.build())
        if (trackAsMove) {
            activeMoveCall = call
        }

        call.enqueue(object : okhttp3.Callback {
            override fun onFailure(call: Call, e: IOException) {
                if (call.isCanceled()) {
                    return
                }
                runOnUiThread {
                    if (isFinishing || isDestroyed) return@runOnUiThread
                    onFinished?.invoke()
                    uiState = uiState.copy(statusText = "ESP32 unreachable (${e.message ?: "offline"})")
                }
            }

            override fun onResponse(call: Call, response: okhttp3.Response) {
                val bodyText = response.body?.string().orEmpty()
                val ok = response.isSuccessful
                val code = response.code
                response.close()
                runOnUiThread {
                    if (isFinishing || isDestroyed) return@runOnUiThread
                    if (ok) {
                        onFinished?.invoke()
                        applyResponseState(bodyText, okLabel)
                    } else {
                        onFinished?.invoke()
                        val errObj = runCatching {
                            jsonParser.parseToJsonElement(bodyText).jsonObject
                        }.getOrNull()
                        val errCode = errObj?.get("error")?.jsonPrimitive?.contentOrNull
                        val errMsg = errObj?.get("message")?.jsonPrimitive?.contentOrNull
                        uiState = uiState.copy(
                            statusText = errMsg ?: "HTTP $code",
                            estop = if (errCode == "ERR_ESTOP_ACTIVE") true else uiState.estop,
                        )
                    }
                }
            }
        })
    }

    private fun applyResponseState(bodyText: String, fallbackLabel: String) {
        val parsed = runCatching { jsonParser.parseToJsonElement(bodyText).jsonObject }.getOrNull()
        if (parsed == null) {
            uiState = uiState.copy(statusText = fallbackLabel)
            return
        }
        val angles = parsed["angles"]?.jsonObject
        val target = parsed["target"]?.jsonObject ?: angles
        val b = angles?.get("base")?.jsonPrimitive?.intOrNull
        val s = angles?.get("shoulder")?.jsonPrimitive?.intOrNull
        val e = angles?.get("elbow")?.jsonPrimitive?.intOrNull
        val c = angles?.get("claw")?.jsonPrimitive?.intOrNull
        val tb = target?.get("base")?.jsonPrimitive?.intOrNull
        val ts = target?.get("shoulder")?.jsonPrimitive?.intOrNull
        val te = target?.get("elbow")?.jsonPrimitive?.intOrNull
        val tc = target?.get("claw")?.jsonPrimitive?.intOrNull
        val q = parsed["queuePending"]?.jsonPrimitive?.intOrNull ?: 0
        val ic = parsed["interruptCount"]?.jsonPrimitive?.intOrNull ?: 0
        val estop = parsed["estop"]?.jsonPrimitive?.booleanOrNull
        val ledOn = parsed["ledOn"]?.jsonPrimitive?.booleanOrNull
        val speedLevel = parsed["speedLevel"]?.jsonPrimitive?.contentOrNull

        val telemetry = if (b != null && s != null && e != null && c != null) {
            "Angles: B$b° S$s° E$e° C$c° | Queue: $q | Int: $ic"
        } else {
            uiState.telemetryLine
        }

        uiState = uiState.copy(
            statusText = fallbackLabel,
            telemetryLine = telemetry,
            base = if (tb != null && "base" !in draggingJoints) tb.toFloat() else uiState.base,
            shoulder = if (ts != null && "shoulder" !in draggingJoints) ts.toFloat() else uiState.shoulder,
            elbow = if (te != null && "elbow" !in draggingJoints) te.toFloat() else uiState.elbow,
            claw = if (tc != null && "claw" !in draggingJoints) tc.toFloat() else uiState.claw,
            estop = estop ?: uiState.estop,
            ledOn = ledOn ?: uiState.ledOn,
            speedLevel = speedLevel ?: uiState.speedLevel,
        )
    }
}
