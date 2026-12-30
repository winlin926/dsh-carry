package com.winlin926.dshcarry.net

import java.io.IOException
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.Inet4Address
import java.net.InetAddress
import java.util.UUID
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive

/** A single Wi-Fi/Ethernet broadcast. Only the sender's own private address is a candidate. */
internal object LanDiscovery {
    private const val PORT = 43128
    private const val WINDOW_MS = 1_500L

    internal fun candidate(query: String, fingerprint: String, reply: String, sender: InetAddress): String? {
        if (sender !is Inet4Address || !sender.isSiteLocalAddress) return null
        val prefix = "$query $fingerprint "
        if (!reply.startsWith(prefix)) return null
        val port = reply.substring(prefix.length).toIntOrNull()?.takeIf { it in 1..65535 } ?: return null
        return HostUrlPolicy.normalizeHostOrigin("http://${sender.hostAddress}:$port")
    }

    suspend fun <T : Any> find(fingerprint: String, verify: suspend (String) -> T?): T? {
        val query = "dsh-carry/1 " + UUID.randomUUID().toString().replace("-", "")
        val bytes = query.toByteArray()
        try {
            DatagramSocket().use { socket ->
                socket.broadcast = true
                socket.send(DatagramPacket(bytes, bytes.size, InetAddress.getByName("255.255.255.255"), PORT))
                val buffer = ByteArray(128)
                val start = System.nanoTime()
                while (true) {
                    currentCoroutineContext().ensureActive()
                    val remaining = WINDOW_MS - (System.nanoTime() - start) / 1_000_000
                    if (remaining <= 0) return null
                    socket.soTimeout = remaining.toInt()
                    val packet = DatagramPacket(buffer, buffer.size)
                    socket.receive(packet)
                    val origin = candidate(query, fingerprint, buffer.decodeToString(0, packet.length), packet.address)
                    if (origin != null) verify(origin)?.let { return it }
                }
            }
        } catch (_: IOException) {
            return null
        } catch (_: SecurityException) {
            return null
        }
    }
}
