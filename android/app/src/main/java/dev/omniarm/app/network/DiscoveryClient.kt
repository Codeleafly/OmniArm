package dev.omniarm.app.network

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetSocketAddress
import java.net.SocketTimeoutException

data class DiscoveredServer(
    val host: String,
    val wsPort: Int,
    val name: String,
) {
    val wsUrl: String get() = "ws://$host:$wsPort"
}

/**
 * Tiny zero-dependency LAN UDP auto-discovery listener.
 * Finds the running `omniarm serve` CLI server automatically even when the
 * Wi-Fi router assigns a new DHCP IP — zero manual IP typing required.
 */
object DiscoveryClient {
    const val DISCOVERY_PORT = 8766
    private val json = Json { ignoreUnknownKeys = true }

    suspend fun discoverOnce(timeoutMs: Int = 3500): DiscoveredServer? = withContext(Dispatchers.IO) {
        var socket: DatagramSocket? = null
        try {
            socket = DatagramSocket(null).apply {
                reuseAddress = true
                bind(InetSocketAddress(DISCOVERY_PORT))
            }
            val deadlineNs = System.nanoTime() + timeoutMs.toLong() * 1_000_000L
            val buf = ByteArray(256)
            while (true) {
                val remainingMs = ((deadlineNs - System.nanoTime()) / 1_000_000L).toInt()
                if (remainingMs <= 0) return@withContext null
                socket.soTimeout = remainingMs
                val packet = DatagramPacket(buf, buf.size)
                try {
                    socket.receive(packet)
                } catch (_: SocketTimeoutException) {
                    return@withContext null
                }
                val text = String(packet.data, packet.offset, packet.length, Charsets.UTF_8).trim()
                val obj = runCatching { json.parseToJsonElement(text).jsonObject }.getOrNull() ?: continue
                if (obj["omniarm"]?.jsonPrimitive?.intOrNull != 1) continue
                val port = obj["port"]?.jsonPrimitive?.intOrNull ?: continue
                if (port !in 1024..65535) continue
                val name = obj["name"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: "omniarm-server"
                val host = packet.address?.hostAddress ?: continue
                return@withContext DiscoveredServer(host = host, wsPort = port, name = name)
            }
        } catch (_: Exception) {
            null
        } finally {
            socket?.close()
        }
    }
}
