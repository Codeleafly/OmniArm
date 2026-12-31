package dev.omniarm.app.service

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.BatteryManager
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import dev.omniarm.app.BuildConfig
import dev.omniarm.app.MainActivity
import dev.omniarm.app.R
import dev.omniarm.app.camera.CameraSnapshotController
import dev.omniarm.app.camera.CameraSnapshotException
import dev.omniarm.app.camera.TorchController
import dev.omniarm.app.network.ConnectionUiStatus
import dev.omniarm.app.network.PilotWsClient
import dev.omniarm.app.protocol.CmdErrorDto
import dev.omniarm.app.protocol.ErrorCodes
import dev.omniarm.app.security.HmacAuth
import dev.omniarm.app.security.SafetyGate
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.put
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.util.concurrent.TimeUnit

/**
 * Foreground service keeping the persistent `omniarm serve` WebSocket link
 * ([PilotWsClient]), remote Camera2 JPEG snapshot capture, flashlight control,
 * optional ESP32 HTTP relay, and 1-tap Pause kill-switch alive.
 */
class PilotForegroundService : Service() {
    companion object {
        const val CHANNEL_ID = "omniarm_connection"
        const val NOTIFICATION_ID = 1001
        const val ACTION_CONNECT = "dev.omniarm.app.ACTION_CONNECT"
        const val ACTION_TOGGLE_PAUSE = "dev.omniarm.app.ACTION_TOGGLE_PAUSE"
        const val ACTION_DISCONNECT = "dev.omniarm.app.ACTION_DISCONNECT"

        private const val EXTRA_SMART_URL = "smart_url"
        private const val EXTRA_ALLOW_INSECURE_WS = "allow_insecure_ws"

        private val _connectionStatus = MutableStateFlow(ConnectionUiStatus())
        val connectionStatus: StateFlow<ConnectionUiStatus> = _connectionStatus.asStateFlow()

        private val _lastSnapshotInfo = MutableStateFlow<String?>(null)
        val lastSnapshotInfo: StateFlow<String?> = _lastSnapshotInfo.asStateFlow()

        @Volatile
        private var relayEsp32Url: String = "http://192.168.4.1"

        @Volatile
        private var relayEsp32Token: String = ""

        @Volatile
        private var relayAllowLanHttp: Boolean = false

        @Volatile
        private var activeClient: PilotWsClient? = null

        fun updateEsp32RelayConfig(
            esp32Url: String,
            apiToken: String,
            allowLanHttp: Boolean,
        ) {
            relayEsp32Url = esp32Url.trim()
            relayEsp32Token = apiToken.trim()
            relayAllowLanHttp = allowLanHttp
        }

        fun startAndConnect(
            context: Context,
            smartUrl: String,
            allowInsecureWs: Boolean,
        ) {
            val intent = Intent(context, PilotForegroundService::class.java).apply {
                action = ACTION_CONNECT
                putExtra(EXTRA_SMART_URL, smartUrl)
                putExtra(EXTRA_ALLOW_INSECURE_WS, allowInsecureWs)
            }
            ContextCompat.startForegroundService(context, intent)
        }

        fun disconnect(context: Context) {
            stop(context)
        }

        fun stop(context: Context) {
            activeClient?.disconnect(clearCredentials = true)
            activeClient = null
            _connectionStatus.value = ConnectionUiStatus()
            context.stopService(Intent(context, PilotForegroundService::class.java))
        }
    }

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private lateinit var torchController: TorchController
    private lateinit var snapshotController: CameraSnapshotController
    private var statusCollectorStarted = false

    private val relayHttpClient = OkHttpClient.Builder()
        .connectTimeout(2, TimeUnit.SECONDS)
        .readTimeout(3, TimeUnit.SECONDS)
        .followRedirects(false)
        .followSslRedirects(false)
        .build()
    private val emptyPostBody = ByteArray(0).toRequestBody(null)
    private val jsonParser = Json { ignoreUnknownKeys = true }

    override fun onCreate() {
        super.onCreate()
        createChannel()
        torchController = TorchController(this)
        torchController.registerTorchCallback()
        snapshotController = CameraSnapshotController(this, torchController)

        if (activeClient == null) {
            activeClient = PilotWsClient(this) { id, command, params, _ ->
                handleCommand(id, command, params)
            }
        }
        startStatusObserver()
    }

    private fun startStatusObserver() {
        if (statusCollectorStarted) return
        val client = activeClient ?: return
        statusCollectorStarted = true
        serviceScope.launch {
            client.status.collect { st ->
                _connectionStatus.value = st
                updateNotification()
            }
        }
        serviceScope.launch {
            SafetyGate.isPaused.collect {
                updateNotification()
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_TOGGLE_PAUSE -> {
                SafetyGate.setPaused(!SafetyGate.isPaused.value)
                updateNotification()
            }

            ACTION_DISCONNECT -> {
                stop(this)
                stopSelf()
                return START_NOT_STICKY
            }

            ACTION_CONNECT -> {
                val smartUrl = intent.getStringExtra(EXTRA_SMART_URL).orEmpty()
                val allowInsecure = intent.getBooleanExtra(EXTRA_ALLOW_INSECURE_WS, false)
                promoteToForeground()
                if (smartUrl.isNotBlank()) {
                    activeClient?.connect(smartUrl, allowInsecure)
                }
                return START_STICKY
            }
        }
        promoteToForeground()
        return START_STICKY
    }

    override fun onDestroy() {
        torchController.unregisterTorchCallback()
        serviceScope.cancel()
        runCatching {
            relayHttpClient.dispatcher.cancelAll()
            relayHttpClient.dispatcher.executorService.shutdown()
            relayHttpClient.connectionPool.evictAll()
        }
        super.onDestroy()
    }

    // Android 15 (API 35) enforces a 6-hour/24h timeout on dataSync foreground services.
    override fun onTimeout(startId: Int, fgsType: Int) {
        SafetyGate.recordLog("FGS timeout reached; stopping cleanly", ok = false)
        activeClient?.disconnect(clearCredentials = false)
        stopSelf(startId)
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun promoteToForeground() {
        val notification = buildNotification()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            val hasCam = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.CAMERA,
            ) == PackageManager.PERMISSION_GRANTED
            val preferredType = if (hasCam) {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC or ServiceInfo.FOREGROUND_SERVICE_TYPE_CAMERA
            } else {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
            }
            try {
                ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, preferredType)
            } catch (_: SecurityException) {
                // Background START_STICKY restart can deny camera FGS type; fall back to dataSync safely.
                ServiceCompat.startForeground(
                    this,
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC,
                )
            }
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ServiceCompat.startForeground(
                this,
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC,
            )
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    private fun JsonElement?.primOrNull(): JsonPrimitive? = this as? JsonPrimitive

    private fun JsonElement?.strictBoolOrNull(): Boolean? {
        val p = this as? JsonPrimitive ?: return null
        return if (p.isString) null else p.booleanOrNull
    }

    private fun updateNotification() {
        runCatching {
            val nm = getSystemService(NotificationManager::class.java) ?: return
            nm.notify(NOTIFICATION_ID, buildNotification())
        }
    }

    private suspend fun handleCommand(id: String, command: String, params: JsonObject) {
        val client = activeClient ?: return

        // Safety gate: E-STOP engage ALWAYS fails safe even while paused.
        val isEstopEngage = command == "arm.estop" &&
            (params["action"].primOrNull()?.contentOrNull ?: "engage") == "engage"
        if (SafetyGate.isPaused.value && !isEstopEngage) {
            SafetyGate.recordLog("Blocked $command (paused)", ok = false)
            client.sendCommandResponse(
                id = id,
                ok = false,
                error = CmdErrorDto(
                    ErrorCodes.ERR_PAUSED_BY_USER,
                    "OmniArm control is paused on the Android device.",
                ),
            )
            return
        }

        when (command) {
            "camera.torch" -> {
                val on = params["on"].strictBoolOrNull()
                if (on == null) {
                    client.sendCommandResponse(
                        id = id,
                        ok = false,
                        error = CmdErrorDto(ErrorCodes.ERR_INVALID_PAYLOAD, "camera.torch requires boolean \"on\"."),
                    )
                    return
                }
                val hasFlash = torchController.hasFlashlight()
                torchController.setTorch(on)
                    .onSuccess {
                        SafetyGate.recordLog("Torch -> ${if (on) "ON" else "OFF"}", ok = true)
                        client.sendCommandResponse(
                            id = id,
                            ok = true,
                            data = buildJsonObject {
                                put("ok", true)
                                put("torchOn", on)
                                put("hasFlashlight", hasFlash)
                            },
                        )
                    }
                    .onFailure { err ->
                        SafetyGate.recordLog("Torch failed", ok = false)
                        client.sendCommandResponse(
                            id = id,
                            ok = false,
                            error = CmdErrorDto(
                                ErrorCodes.ERR_UNSUPPORTED,
                                err.message ?: "Flashlight unavailable.",
                            ),
                        )
                    }
            }

            "camera.torch_status", "camera.status" -> {
                val cameraGranted = ContextCompat.checkSelfPermission(
                    this,
                    Manifest.permission.CAMERA,
                ) == PackageManager.PERMISSION_GRANTED
                val hasFlash = torchController.hasFlashlight()
                val torchOn = TorchController.isTorchOn()
                client.sendCommandResponse(
                    id = id,
                    ok = true,
                    data = buildJsonObject {
                        put("ok", true)
                        put("cameraGranted", cameraGranted)
                        put("torchOn", torchOn)
                        put("hasFlashlight", hasFlash)
                    },
                )
            }

            "camera.snapshot" -> {
                val camera = params["camera"].primOrNull()?.contentOrNull ?: "back"
                val maxWidth = params["maxWidth"].primOrNull()?.intOrNull ?: 1280
                val quality = params["quality"].primOrNull()?.intOrNull ?: 80
                val torch = params["torch"].strictBoolOrNull()

                val res = snapshotController.captureSnapshot(
                    camera = camera,
                    maxWidth = maxWidth,
                    quality = quality,
                    torch = torch,
                )
                res.onSuccess { snap ->
                    val sha256 = HmacAuth.sha256Hex(snap.jpegBytes)
                    val totalChunks = client.sendBinaryPayload(
                        id = id,
                        kind = "camera_snapshot",
                        mime = "image/jpeg",
                        bytes = snap.jpegBytes,
                        sha256 = sha256,
                    )
                    if (totalChunks <= 0) {
                        SafetyGate.recordLog("Snap send failed (offline)", ok = false)
                        client.sendCommandResponse(
                            id = id,
                            ok = false,
                            error = CmdErrorDto(ErrorCodes.ERR_DEVICE_OFFLINE, "Failed to transmit snapshot frame over WebSocket."),
                        )
                        return@onSuccess
                    }
                    _lastSnapshotInfo.value = "${snap.width}x${snap.height} (${snap.jpegBytes.size} B, ${snap.camera})"
                    SafetyGate.recordLog("Snap ${snap.width}x${snap.height} (${snap.jpegBytes.size}B)", ok = true)
                    client.sendCommandResponse(
                        id = id,
                        ok = true,
                        data = buildJsonObject {
                            put("ok", true)
                            put("hasBinary", true)
                            put("totalChunks", totalChunks)
                            put("sha256", sha256)
                            put("width", snap.width)
                            put("height", snap.height)
                            put("bytes", snap.jpegBytes.size)
                            put("mime", "image/jpeg")
                            put("camera", snap.camera)
                            put("torchOn", TorchController.isTorchOn())
                        },
                    )
                }.onFailure { err ->
                    val code = if (err is CameraSnapshotException) err.code else ErrorCodes.ERR_INTERNAL
                    SafetyGate.recordLog("Snap failed ($code)", ok = false)
                    client.sendCommandResponse(
                        id = id,
                        ok = false,
                        error = CmdErrorDto(code, err.message ?: "Camera snapshot failed."),
                    )
                }
            }

            "device_info" -> {
                val cameraGranted = ContextCompat.checkSelfPermission(
                    this,
                    Manifest.permission.CAMERA,
                ) == PackageManager.PERMISSION_GRANTED
                val bm = getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
                val battery = bm?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) ?: -1
                client.sendCommandResponse(
                    id = id,
                    ok = true,
                    data = buildJsonObject {
                        put("ok", true)
                        put("platform", "android")
                        put("deviceName", "${Build.MANUFACTURER} ${Build.MODEL}".trim())
                        put("osVersion", Build.VERSION.RELEASE ?: "")
                        put("sdkInt", Build.VERSION.SDK_INT)
                        put("appVersion", BuildConfig.VERSION_NAME)
                        put("batteryLevel", battery)
                        put("cameraGranted", cameraGranted)
                        put("torchOn", TorchController.isTorchOn())
                        put("hasFlashlight", torchController.hasFlashlight())
                        put("paused", SafetyGate.isPaused.value)
                        put("esp32Configured", relayEsp32Url.isNotBlank())
                    },
                )
            }

            else -> {
                if (command.startsWith("arm.")) {
                    relayArmCommand(client, id, command, params)
                } else {
                    client.sendCommandResponse(
                        id = id,
                        ok = false,
                        error = CmdErrorDto(
                            ErrorCodes.ERR_UNSUPPORTED,
                            "Command \"$command\" is not supported on Android companion.",
                        ),
                    )
                }
            }
        }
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

    private fun buildSafeEsp32Url(path: String, query: Map<String, String>): HttpUrl? {
        val raw = relayEsp32Url
        if (raw.isBlank() || raw.any { it <= ' ' || it == '\u007f' }) return null
        val parsed = raw.trimEnd('/').toHttpUrlOrNull() ?: return null
        val isDefaultLocal = parsed.scheme == "http" && (
            parsed.host == "192.168.4.1" || parsed.host == "127.0.0.1" || parsed.host == "localhost"
            )
        val isOptInLan = relayAllowLanHttp && parsed.scheme == "http" && isPrivateLanIpv4(parsed.host)
        if (parsed.scheme != "https" && !isDefaultLocal && !isOptInLan) return null

        val builder = parsed.newBuilder()
        path.trimStart('/').split('/').filter { it.isNotEmpty() }.forEach { seg ->
            builder.addPathSegment(seg)
        }
        query.forEach { (k, v) -> builder.addQueryParameter(k, v) }
        return builder.build()
    }

    private suspend fun relayArmCommand(
        client: PilotWsClient,
        id: String,
        command: String,
        params: JsonObject,
    ) = withContext(Dispatchers.IO) {
        val (method, path, query) = when (command) {
            "arm.status" -> Triple("GET", "/api/status", emptyMap())
            "arm.pinmap" -> Triple("GET", "/api/pinmap", emptyMap())
            "arm.home" -> Triple("POST", "/api/home", emptyMap())
            "arm.center_seq" -> Triple("POST", "/api/center-seq", emptyMap())
            "arm.sweep_test" -> Triple("POST", "/api/sweep-test", emptyMap())
            "arm.wave" -> Triple("POST", "/api/wave", emptyMap())
            "arm.demo" -> Triple("POST", "/api/demo", emptyMap())
            "arm.stop" -> Triple("POST", "/api/interrupt", emptyMap())
            "arm.interrupt" -> Triple("POST", "/api/interrupt", emptyMap())
            "arm.estop" -> Triple(
                "POST",
                "/api/estop",
                mapOf("action" to (params["action"].primOrNull()?.contentOrNull ?: "engage")),
            )
            "arm.led" -> Triple(
                "POST",
                "/api/led",
                mapOf("on" to if (params["on"].strictBoolOrNull() == true) "1" else "0"),
            )
            "arm.speed" -> {
                val level = params["level"].primOrNull()?.contentOrNull ?: "normal"
                if (level !in listOf("slow", "normal", "fast")) {
                    client.sendCommandResponse(
                        id = id,
                        ok = false,
                        error = CmdErrorDto(ErrorCodes.ERR_INVALID_PAYLOAD, "Invalid speed level \"$level\"."),
                    )
                    return@withContext
                }
                Triple("POST", "/api/speed", mapOf("level" to level))
            }
            "arm.grip" -> {
                val st = params["state"].primOrNull()?.contentOrNull
                if (st == "open" || st == "close") {
                    Triple("POST", "/api/grip", mapOf("state" to st))
                } else {
                    val angle = (params["angle"].primOrNull()?.intOrNull ?: 90).coerceIn(0, 180)
                    Triple("POST", "/api/move", mapOf("claw" to angle.toString()))
                }
            }
            "arm.move" -> {
                val q = mutableMapOf<String, String>()
                for (joint in listOf("base", "shoulder", "elbow", "claw")) {
                    params[joint].primOrNull()?.intOrNull?.let { q[joint] = it.coerceIn(0, 180).toString() }
                }
                if (q.isEmpty()) {
                    client.sendCommandResponse(
                        id = id,
                        ok = false,
                        error = CmdErrorDto(ErrorCodes.ERR_INVALID_PAYLOAD, "arm.move requires at least one joint angle."),
                    )
                    return@withContext
                }
                if (params["interrupt"].strictBoolOrNull() == true) {
                    q["interrupt"] = "1"
                }
                Triple("POST", "/api/move", q)
            }
            else -> {
                client.sendCommandResponse(
                    id = id,
                    ok = false,
                    error = CmdErrorDto(
                        ErrorCodes.ERR_UNSUPPORTED,
                        "ESP32 relay does not support \"$command\".",
                    ),
                )
                return@withContext
            }
        }

        val url = buildSafeEsp32Url(path, query)
        if (url == null) {
            client.sendCommandResponse(
                id = id,
                ok = false,
                error = CmdErrorDto(
                    ErrorCodes.ERR_DEVICE_OFFLINE,
                    "ESP32 URL not configured or blocked by LAN HTTP policy.",
                ),
            )
            return@withContext
        }

        val reqBuilder = Request.Builder()
            .url(url)
            .header("X-OmniArm-Client", "android-relay-${BuildConfig.VERSION_NAME}")
        if (method == "POST") reqBuilder.post(emptyPostBody) else reqBuilder.get()
        if (relayEsp32Token.isNotBlank()) {
            reqBuilder.header("X-OmniArm-Token", relayEsp32Token)
        }

        try {
            relayHttpClient.newCall(reqBuilder.build()).execute().use { resp ->
                val body = resp.body?.string().orEmpty()
                val parsed = runCatching { jsonParser.parseToJsonElement(body) as? JsonObject }.getOrNull()
                if (resp.isSuccessful) {
                    SafetyGate.recordLog("Relay $command", ok = true)
                    client.sendCommandResponse(
                        id = id,
                        ok = true,
                        data = parsed ?: buildJsonObject { put("ok", true) },
                    )
                } else {
                    val code = parsed?.get("error").primOrNull()?.contentOrNull ?: ErrorCodes.ERR_INTERNAL
                    val msg = parsed?.get("message").primOrNull()?.contentOrNull ?: "ESP32 HTTP ${resp.code}"
                    client.sendCommandResponse(id = id, ok = false, error = CmdErrorDto(code, msg))
                }
            }
        } catch (t: Throwable) {
            SafetyGate.recordLog("Relay $command offline", ok = false)
            client.sendCommandResponse(
                id = id,
                ok = false,
                error = CmdErrorDto(ErrorCodes.ERR_DEVICE_OFFLINE, "ESP32 unreachable: ${t.message}"),
            )
        }
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                getString(R.string.notification_channel_name),
                NotificationManager.IMPORTANCE_LOW,
            ).apply {
                description = getString(R.string.notification_channel_desc)
            }
            getSystemService(NotificationManager::class.java)?.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(): Notification {
        val openIntent = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val paused = SafetyGate.isPaused.value
        val pauseIntent = PendingIntent.getService(
            this,
            1,
            Intent(this, PilotForegroundService::class.java).setAction(ACTION_TOGGLE_PAUSE),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
        val status = _connectionStatus.value
        val title = when {
            paused -> "OmniArm (Paused)"
            status.state == dev.omniarm.app.network.ConnectionState.CONNECTED -> "OmniArm Connected"
            status.state == dev.omniarm.app.network.ConnectionState.CONNECTING -> "OmniArm Connecting..."
            status.state == dev.omniarm.app.network.ConnectionState.RECONNECTING -> "OmniArm Reconnecting..."
            else -> "OmniArm Ready"
        }
        val text = if (status.latencyMs != null && status.state == dev.omniarm.app.network.ConnectionState.CONNECTED) {
            "CLI ${status.host ?: ""} (${status.latencyMs}ms) • Camera & Torch"
        } else {
            "External Camera & 4-DOF Controller"
        }
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title)
            .setContentText(text)
            .setContentIntent(openIntent)
            .setOngoing(true)
            .addAction(0, if (paused) "Resume" else "Pause", pauseIntent)
            .build()
    }
}
