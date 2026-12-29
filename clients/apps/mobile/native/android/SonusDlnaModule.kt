package com.sonus.mobile

import android.content.Context
import android.net.wifi.WifiManager
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.net.SocketTimeoutException
import java.net.URL
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicReference

/**
 * Lightweight native Android bridge for DLNA / UPnP Smart TVs:
 * 1. SSDP multicast discovery (`discoverSsdp`) with WifiManager.MulticastLock.
 * 2. Zero-disk streaming HTTP relay (`startAudioRelay` / `stopAudioRelay`) so DLNA TVs
 *    (such as Samsung Tizen / LG webOS) that reject HTTPS or TLS 1.3 can stream the backend
 *    `/api/v1/cast/stream/{castToken}` endpoint over plain LAN HTTP with full Range support.
 */
class SonusDlnaModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  private data class RelayConfig(
    val token: String,
    val audioUrl: String,
    val coverUrl: String?,
    val authToken: String?,
    val knownContentLength: Long
  )

  private val discoveryExecutor = Executors.newSingleThreadExecutor()
  private val relayExecutor = Executors.newCachedThreadPool()
  private val activeRelay = AtomicReference<RelayConfig?>(null)

  @Volatile
  private var relayServerSocket: ServerSocket? = null

  @Volatile
  private var relayPort: Int = 0

  override fun getName(): String = "SonusDlna"

  override fun invalidate() {
    super.invalidate()
    stopRelayInternal()
    discoveryExecutor.shutdownNow()
    relayExecutor.shutdownNow()
  }

  @ReactMethod
  fun discoverSsdp(timeoutMs: Double, promise: Promise) {
    val effectiveTimeout = timeoutMs.toInt().coerceIn(1000, 6000)
    discoveryExecutor.execute {
      var multicastLock: WifiManager.MulticastLock? = null
      var socket: DatagramSocket? = null
      try {
        val wifiManager = reactContext.applicationContext
          .getSystemService(Context.WIFI_SERVICE) as? WifiManager
        multicastLock = wifiManager?.createMulticastLock("SonusDlnaSsdpLock")?.apply {
          setReferenceCounted(false)
          acquire()
        }

        socket = DatagramSocket(null).apply {
          reuseAddress = true
          bind(InetSocketAddress(0))
          soTimeout = 450
        }

        val group = InetAddress.getByName("239.255.255.250")
        val searchTargets = listOf(
          "urn:schemas-upnp-org:device:MediaRenderer:1",
          "urn:schemas-upnp-org:service:AVTransport:1",
          "ssdp:all"
        )

        for (st in searchTargets) {
          val msg = (
            "M-SEARCH * HTTP/1.1\r\n" +
              "HOST: 239.255.255.250:1900\r\n" +
              "MAN: \"ssdp:discover\"\r\n" +
              "MX: 2\r\n" +
              "ST: $st\r\n\r\n"
            ).toByteArray(Charsets.UTF_8)
          val packet = DatagramPacket(msg, msg.size, group, 1900)
          try {
            socket.send(packet)
          } catch (_: Exception) {
            // Continue with remaining search targets
          }
        }

        val locations = LinkedHashSet<String>()
        val deadline = System.currentTimeMillis() + effectiveTimeout
        val buffer = ByteArray(4096)

        while (System.currentTimeMillis() < deadline) {
          val reply = DatagramPacket(buffer, buffer.size)
          try {
            socket.receive(reply)
            val text = String(reply.data, 0, reply.length, Charsets.UTF_8)
            val locLine = text.lineSequence().firstOrNull {
              it.startsWith("LOCATION:", ignoreCase = true)
            }
            val location = locLine?.substringAfter(":")?.trim()
            if (!location.isNullOrBlank()) {
              locations.add(location)
            }
          } catch (_: SocketTimeoutException) {
            // Loop until overall deadline
          }
        }

        val result = Arguments.createArray()
        for (loc in locations) {
          result.pushString(loc)
        }
        promise.resolve(result)
      } catch (ex: Exception) {
        promise.reject("SSDP_ERROR", ex.message ?: "SSDP discovery failed", ex)
      } finally {
        try {
          socket?.close()
        } catch (_: Exception) {
        }
        try {
          if (multicastLock?.isHeld == true) {
            multicastLock.release()
          }
        } catch (_: Exception) {
        }
      }
    }
  }

  @ReactMethod
  fun startAudioRelay(
    audioUrl: String,
    coverUrl: String?,
    authToken: String?,
    knownContentLength: Double,
    promise: Promise
  ) {
    relayExecutor.execute {
      try {
        val lanIp = findWifiIpv4()
          ?: throw IllegalStateException("Brak adresu IPv4 w lokalnej sieci Wi-Fi.")

        ensureRelayServer()

        val token = UUID.randomUUID().toString().replace("-", "").take(16)
        val contentLen = if (knownContentLength > 0) knownContentLength.toLong() else -1L
        activeRelay.set(
          RelayConfig(
            token = token,
            audioUrl = audioUrl,
            coverUrl = coverUrl?.takeIf { it.isNotBlank() },
            authToken = authToken?.takeIf { it.isNotBlank() },
            knownContentLength = contentLen
          )
        )

        val base = "http://$lanIp:$relayPort"
        val map = Arguments.createMap().apply {
          putString("audioUrl", "$base/cast/$token.mp3")
          if (!coverUrl.isNullOrBlank()) {
            putString("coverUrl", "$base/cover/$token.jpg")
          } else {
            putNull("coverUrl")
          }
        }
        promise.resolve(map)
      } catch (ex: Exception) {
        promise.reject("RELAY_ERROR", ex.message ?: "Failed to start DLNA HTTP relay", ex)
      }
    }
  }

  @ReactMethod
  fun stopAudioRelay(promise: Promise) {
    activeRelay.set(null)
    promise.resolve(true)
  }

  @Synchronized
  private fun ensureRelayServer() {
    val existing = relayServerSocket
    if (existing != null && !existing.isClosed) {
      return
    }
    val server = ServerSocket(0)
    relayServerSocket = server
    relayPort = server.localPort

    relayExecutor.execute {
      while (!server.isClosed) {
        try {
          val client = server.accept()
          relayExecutor.execute { handleRelayClient(client) }
        } catch (_: Exception) {
          if (server.isClosed) {
            break
          }
        }
      }
    }
  }

  private fun stopRelayInternal() {
    activeRelay.set(null)
    try {
      relayServerSocket?.close()
    } catch (_: Exception) {
    }
    relayServerSocket = null
    relayPort = 0
  }

  private fun handleRelayClient(client: Socket) {
    client.use { sock ->
      sock.soTimeout = 30_000
      val reader = BufferedReader(InputStreamReader(sock.getInputStream(), Charsets.ISO_8859_1))
      val requestLine = reader.readLine() ?: return
      val parts = requestLine.split(" ")
      if (parts.size < 2) return

      val method = parts[0].uppercase()
      val path = parts[1]

      var rangeHeader: String? = null
      while (true) {
        val line = reader.readLine() ?: break
        if (line.isEmpty()) break
        if (line.startsWith("Range:", ignoreCase = true)) {
          rangeHeader = line.substringAfter(":").trim()
        }
      }

      val out = sock.getOutputStream()
      val cfg = activeRelay.get()
      if (cfg == null || !path.contains(cfg.token)) {
        out.write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray())
        out.flush()
        return
      }

      val isCover = path.startsWith("/cover/")
      val upstreamUrl = if (isCover) cfg.coverUrl else cfg.audioUrl
      if (upstreamUrl.isNullOrBlank()) {
        out.write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray())
        out.flush()
        return
      }

      // Fast path for DLNA HEAD probes when Content-Length is already known
      if (!isCover && method == "HEAD" && cfg.knownContentLength > 0) {
        val headResp = buildString {
          append("HTTP/1.1 200 OK\r\n")
          append("Content-Type: audio/mpeg\r\n")
          append("Content-Length: ${cfg.knownContentLength}\r\n")
          append("Accept-Ranges: bytes\r\n")
          append("Access-Control-Allow-Origin: *\r\n")
          append("transferMode.dlna.org: Streaming\r\n")
          append("contentFeatures.dlna.org: DLNA.ORG_PN=MP3;DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000\r\n")
          append("Connection: close\r\n\r\n")
        }
        out.write(headResp.toByteArray(Charsets.ISO_8859_1))
        out.flush()
        return
      }

      var conn: HttpURLConnection? = null
      try {
        conn = (URL(upstreamUrl).openConnection() as HttpURLConnection).apply {
          requestMethod = if (method == "HEAD") "HEAD" else "GET"
          connectTimeout = 15_000
          readTimeout = 45_000
          instanceFollowRedirects = true
          if (!isCover && !cfg.authToken.isNullOrBlank()) {
            setRequestProperty("Authorization", "Bearer ${cfg.authToken}")
          }
          if (!isCover && !rangeHeader.isNullOrBlank()) {
            setRequestProperty("Range", rangeHeader)
          }
        }

        val statusCode = conn.responseCode
        val statusMsg = conn.responseMessage ?: if (statusCode == 206) "Partial Content" else "OK"
        val contentType = if (isCover) {
          conn.contentType ?: "image/jpeg"
        } else {
          "audio/mpeg"
        }
        val contentRange = conn.getHeaderField("Content-Range")
        val upstreamLen = conn.getHeaderField("Content-Length")
        val resolvedLen = upstreamLen
          ?: if (!isCover && rangeHeader.isNullOrBlank() && cfg.knownContentLength > 0) {
            cfg.knownContentLength.toString()
          } else {
            null
          }

        val headerText = buildString {
          append("HTTP/1.1 $statusCode $statusMsg\r\n")
          append("Content-Type: $contentType\r\n")
          if (!resolvedLen.isNullOrBlank()) {
            append("Content-Length: $resolvedLen\r\n")
          }
          if (!contentRange.isNullOrBlank()) {
            append("Content-Range: $contentRange\r\n")
          }
          append("Access-Control-Allow-Origin: *\r\n")
          if (!isCover) {
            append("Accept-Ranges: bytes\r\n")
            append("transferMode.dlna.org: Streaming\r\n")
            append("contentFeatures.dlna.org: DLNA.ORG_PN=MP3;DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000\r\n")
          }
          append("Connection: close\r\n\r\n")
        }
        out.write(headerText.toByteArray(Charsets.ISO_8859_1))
        out.flush()

        if (method != "HEAD") {
          val stream = if (statusCode < 400) conn.inputStream else conn.errorStream
          if (stream != null) {
            stream.use { input ->
              val buf = ByteArray(32 * 1024)
              while (true) {
                val read = input.read(buf)
                if (read <= 0) break
                out.write(buf, 0, read)
              }
              out.flush()
            }
          }
        }
      } catch (_: Exception) {
        try {
          out.write("HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".toByteArray())
          out.flush()
        } catch (_: Exception) {
        }
      } finally {
        conn?.disconnect()
      }
    }
  }

  private fun findWifiIpv4(): String? {
    val preferred = mutableListOf<String>()
    val fallback = mutableListOf<String>()
    val ifaces = NetworkInterface.getNetworkInterfaces() ?: return null
    while (ifaces.hasMoreElements()) {
      val iface = ifaces.nextElement()
      if (!iface.isUp || iface.isLoopback) continue
      val name = iface.name.lowercase()
      if (
        name.startsWith("tun") ||
        name.startsWith("wg") ||
        name.startsWith("rmnet") ||
        name.startsWith("ccmni") ||
        name.startsWith("tailscale") ||
        name.startsWith("dummy")
      ) {
        continue
      }
      val addrs = iface.inetAddresses
      while (addrs.hasMoreElements()) {
        val addr = addrs.nextElement()
        if (addr is Inet4Address && !addr.isLoopbackAddress) {
          val ip = addr.hostAddress ?: continue
          if (ip.startsWith("169.254.") || ip.startsWith("100.")) continue
          if (name.startsWith("wlan") || name.startsWith("wifi") || ip.startsWith("192.168.")) {
            preferred.add(ip)
          } else {
            fallback.add(ip)
          }
        }
      }
    }
    return preferred.firstOrNull() ?: fallback.firstOrNull()
  }
}
