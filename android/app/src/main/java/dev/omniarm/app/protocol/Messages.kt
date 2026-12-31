package dev.omniarm.app.protocol

import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import java.nio.ByteBuffer
import java.nio.ByteOrder

object ProtocolJson {
    val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
        explicitNulls = false
    }
}

object ErrorCodes {
    const val ERR_AUTH_FAILED = "ERR_AUTH_FAILED"
    const val ERR_DEVICE_OFFLINE = "ERR_DEVICE_OFFLINE"
    const val ERR_TARGET_NOT_FOUND = "ERR_TARGET_NOT_FOUND"
    const val ERR_AMBIGUOUS_TARGET = "ERR_AMBIGUOUS_TARGET"
    const val ERR_PAUSED_BY_USER = "ERR_PAUSED_BY_USER"
    const val ERR_ESTOP_ACTIVE = "ERR_ESTOP_ACTIVE"
    const val ERR_QUEUE_FULL = "ERR_QUEUE_FULL"
    const val ERR_USER_DENIED = "ERR_USER_DENIED"
    const val ERR_CAMERA_PERMISSION = "ERR_CAMERA_PERMISSION"
    const val ERR_INVALID_PAYLOAD = "ERR_INVALID_PAYLOAD"
    const val ERR_UNKNOWN_COMMAND = "ERR_UNKNOWN_COMMAND"
    const val ERR_UNSUPPORTED = "ERR_UNSUPPORTED"
    const val ERR_TIMEOUT = "ERR_TIMEOUT"
    const val ERR_INTERNAL = "ERR_INTERNAL"
}

object Capabilities {
    val BASE_ANDROID = listOf(
        "arm.status",
        "arm.move",
        "arm.home",
        "arm.center_seq",
        "arm.sweep_test",
        "arm.wave",
        "arm.demo",
        "arm.pinmap",
        "arm.grip",
        "arm.pose",
        "arm.sequence",
        "arm.interrupt",
        "arm.estop",
        "arm.stop",
        "arm.led",
        "arm.speed",
        "arm.calibrate",
        "camera.torch",
        "camera.torch_status",
        "camera.status",
        "camera.snapshot",
        "camera.stream_frame",
        "device_info",
    )
}

@Serializable
data class WsEnvelope(
    val type: String,
    val nonce: String? = null,
    val serverTs: Long? = null,
    val sessionToken: String? = null,
    val code: String? = null,
    val message: String? = null,
    val id: String? = null,
    val command: String? = null,
    val params: JsonObject? = null,
)

@Serializable
data class AuthResponseMsg(
    val type: String = "auth_response",
    val deviceId: String,
    val deviceName: String,
    val platform: String = "android",
    val sdkInt: Int,
    val osVersion: String? = null,
    val appVersion: String,
    val capabilities: List<String> = Capabilities.BASE_ANDROID,
    val hmac: String,
)

@Serializable
data class CmdErrorDto(
    val code: String,
    val message: String,
)

@Serializable
data class CmdResponseMsg(
    val type: String = "cmd_response",
    val id: String,
    val ok: Boolean,
    val data: JsonElement? = null,
    val error: CmdErrorDto? = null,
)

@Serializable
data class PermissionsState(
    val camera: Boolean,
    val notification: Boolean,
)

@Serializable
data class DeviceStatusMsg(
    val type: String = "device_status",
    val paused: Boolean,
    val permissions: PermissionsState,
    val batteryLevel: Int,
    val platform: String = "android",
    val sdkInt: Int,
    val deviceName: String,
    val appVersion: String,
    val capabilities: List<String> = Capabilities.BASE_ANDROID,
)

@Serializable
data class BinaryFrameMetadata(
    val id: String,
    val kind: String,
    val mime: String = "application/octet-stream",
    val chunkIndex: Int = 0,
    val totalChunks: Int = 1,
    val sha256: String? = null,
)

data class DecodedBinaryFrame(
    val metadata: BinaryFrameMetadata,
    val payload: ByteArray,
) {
    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is DecodedBinaryFrame) return false
        return metadata == other.metadata && payload.contentEquals(other.payload)
    }

    override fun hashCode(): Int = 31 * metadata.hashCode() + payload.contentHashCode()
}

object BinaryFrameCodec {
    private const val MAX_META_BYTES = 1024 * 1024

    fun encode(metadata: BinaryFrameMetadata, payload: ByteArray): ByteArray {
        val metaBytes = ProtocolJson.json.encodeToString(metadata).toByteArray(Charsets.UTF_8)
        require(metaBytes.size in 1..MAX_META_BYTES) { "Invalid binary metadata size: ${metaBytes.size}" }
        val buf = ByteBuffer.allocate(4 + metaBytes.size + payload.size).order(ByteOrder.BIG_ENDIAN)
        buf.putInt(metaBytes.size)
        buf.put(metaBytes)
        buf.put(payload)
        return buf.array()
    }

    fun decode(frame: ByteArray): DecodedBinaryFrame {
        require(frame.size >= 4) { "Binary frame shorter than 4 bytes" }
        val buf = ByteBuffer.wrap(frame).order(ByteOrder.BIG_ENDIAN)
        val metaLen = buf.int
        require(metaLen in 1..MAX_META_BYTES && 4 + metaLen <= frame.size) {
            "Invalid binary metadata length: $metaLen"
        }
        val metaBytes = ByteArray(metaLen)
        buf.get(metaBytes)
        val payload = ByteArray(frame.size - 4 - metaLen)
        buf.get(payload)
        val meta = ProtocolJson.json.decodeFromString<BinaryFrameMetadata>(String(metaBytes, Charsets.UTF_8))
        return DecodedBinaryFrame(meta, payload)
    }
}
