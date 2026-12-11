package com.bodex.mobilevpn

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.VpnService
import android.os.Build
import android.os.ParcelFileDescriptor
import java.io.File
import java.io.FileOutputStream

class BodexVpnService : VpnService() {
    companion object {
        const val ACTION_CONNECT = "com.bodex.mobilevpn.CONNECT"
        const val ACTION_DISCONNECT = "com.bodex.mobilevpn.DISCONNECT"
        const val EXTRA_HOST = "proxy_host"
        const val EXTRA_PORT = "proxy_port"
        const val EXTRA_USERNAME = "proxy_username"
        const val EXTRA_PASSWORD = "proxy_password"
        private const val CHANNEL_ID = "bodex_vpn"
        private const val NOTIFICATION_ID = 4107
    }

    private var tun: ParcelFileDescriptor? = null
    private var started = false

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_DISCONNECT) {
            stopTunnel()
            stopSelf()
            return Service.START_NOT_STICKY
        }
        if (intent?.action != ACTION_CONNECT) {
            stopSelf()
            return Service.START_NOT_STICKY
        }

        val host = intent.getStringExtra(EXTRA_HOST)?.trim().orEmpty()
        val port = intent.getIntExtra(EXTRA_PORT, 0)
        val username = intent.getStringExtra(EXTRA_USERNAME).orEmpty()
        val password = intent.getStringExtra(EXTRA_PASSWORD).orEmpty()
        if (!isIpLiteral(host) || port !in 1..65535 || username.isBlank() != password.isBlank()) {
            stopSelf()
            return Service.START_NOT_STICKY
        }

        startForegroundCompat()
        if (!startTunnel(host, port, username, password)) {
            stopTunnel()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
        }
        return Service.START_NOT_STICKY
    }

    private fun startTunnel(host: String, port: Int, username: String, password: String): Boolean {
        if (started) return true

        val builder = Builder()
            .setSession("BODEX Mobile VPN • TCP")
            .setMtu(1500)
            .addAddress("198.18.0.1", 32)
            .addRoute("0.0.0.0", 0)
            .addDnsServer("198.18.0.2")
            .addAddress("fc00::1", 128)
            .addRoute("::", 0)

        val descriptor = builder.establish() ?: return false
        tun = descriptor

        val config = buildString {
            appendLine("tunnel:")
            appendLine("  mtu: 1500")
            appendLine("  ipv4: 198.18.0.1")
            appendLine("  ipv6: 'fc00::1'")
            appendLine("  icmp: 'off'")
            appendLine("socks5:")
            appendLine("  address: ${yaml(host)}")
            appendLine("  port: $port")
            if (username.isNotBlank()) {
                appendLine("  username: ${yaml(username)}")
                appendLine("  password: ${yaml(password)}")
            }
            appendLine("mapdns:")
            appendLine("  address: 198.18.0.2")
            appendLine("  port: 53")
            appendLine("  network: 100.64.0.0")
            appendLine("  netmask: 255.192.0.0")
            appendLine("  cache-size: 10000")
            appendLine("misc:")
            appendLine("  log-level: warn")
        }

        val configFile = File(cacheDir, "bodex-hev-tcp.yml")
        try {
            FileOutputStream(configFile, false).use {
                it.write(config.toByteArray(Charsets.UTF_8))
            }
        } catch (_: Exception) {
            descriptor.close()
            tun = null
            return false
        }

        if (!HevNative.TProxySetVpnService(this)) {
            descriptor.close()
            tun = null
            return false
        }
        if (!HevNative.TProxyStartService(configFile.absolutePath, descriptor.fd)) {
            HevNative.TProxySetVpnService(null)
            descriptor.close()
            tun = null
            return false
        }

        Thread.sleep(250)
        if (!HevNative.TProxyIsRunning()) {
            HevNative.TProxyStopService()
            HevNative.TProxySetVpnService(null)
            descriptor.close()
            tun = null
            return false
        }

        started = true
        return true
    }

    private fun stopTunnel() {
        if (started || HevNative.TProxyIsRunning()) HevNative.TProxyStopService()
        HevNative.TProxySetVpnService(null)
        try { tun?.close() } catch (_: Exception) {}
        tun = null
        started = false
    }

    private fun isIpLiteral(host: String): Boolean {
        if (!host.matches(Regex("^[0-9a-fA-F:.]+$")) || !(host.contains('.') || host.contains(':'))) {
            return false
        }
        return try {
            java.net.InetAddress.getByName(host)
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun yaml(value: String): String = "'" + value.replace("'", "''") + "'"

    private fun startForegroundCompat() {
        val manager = getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            manager.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "BODEX Mobile VPN", NotificationManager.IMPORTANCE_LOW)
            )
        }
        val notification = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION") Notification.Builder(this)
        }.setContentTitle("BODEX Mobile VPN")
            .setContentText("نفق SOCKS5 — TCP فقط")
            .setSmallIcon(android.R.drawable.stat_sys_warning)
            .setOngoing(true)
            .build()

        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    override fun onRevoke() {
        stopTunnel()
        stopSelf()
        super.onRevoke()
    }

    override fun onDestroy() {
        stopTunnel()
        super.onDestroy()
    }
}
