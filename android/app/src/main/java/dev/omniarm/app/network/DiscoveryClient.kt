package dev.omniarm.app.network

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetSocketAddress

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
                soTimeout = timeoutMs
                bind(InetSocketAddress(DISCOVERY_PORT))
            }
            val buf = ByteArray(256)
            val packet = DatagramPacket(buf, buf.size)
            socket.receive(packet)
            val text = String(packet.data, packet.offset, packet.length, Charsets.UTF_8)
            val obj = json.parseToJsonElement(text).jsonObject
            if (obj["omniarm"]?.jsonPrimitive?.intOrNull != 1) return@withContext null
            val port = obj["port"]?.jsonPrimitive?.intOrNull ?: 8765
            val name = obj["name"]?.jsonPrimitive?.content ?: "omniarm-server"
            val host = packet.address?.hostAddress ?: return@withContext null
            DiscoveredServer(host = host, wsPort = port, name = name)
        } catch (_: Exception) {
            null
        } finally {
            socket?.close()
        }
    }
}
