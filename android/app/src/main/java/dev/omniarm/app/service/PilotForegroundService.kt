package dev.omniarm.app.service

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import dev.omniarm.app.MainActivity
import dev.omniarm.app.R
import dev.omniarm.app.network.ConnectionUiStatus
import dev.omniarm.app.network.PilotWsClient
import dev.omniarm.app.security.SafetyGate
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Stage D scaffold: optional foreground service for keeping a persistent
 * `omniarm serve` WebSocket link ([PilotWsClient]) and Pause kill-switch alive.
 * In v0.0.1-alpha, `MainActivity` uses Direct ESP32 HTTP + TorchController +
 * UDP Auto-Find CLI directly without starting this service yet.
 */
class PilotForegroundService : Service() {
    companion object {
        const val CHANNEL_ID = "omniarm_connection"
        const val NOTIFICATION_ID = 1001
        const val ACTION_TOGGLE_PAUSE = "dev.omniarm.app.ACTION_TOGGLE_PAUSE"
        const val ACTION_DISCONNECT = "dev.omniarm.app.ACTION_DISCONNECT"

        private val _connectionStatus = MutableStateFlow(ConnectionUiStatus())
        val connectionStatus: StateFlow<ConnectionUiStatus> = _connectionStatus.asStateFlow()

        private var activeClient: PilotWsClient? = null

        fun stop(context: Context) {
            activeClient?.disconnect()
            activeClient = null
            _connectionStatus.value = ConnectionUiStatus()
            context.stopService(Intent(context, PilotForegroundService::class.java))
        }
    }

    override fun onCreate() {
        super.onCreate()
        createChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_TOGGLE_PAUSE -> {
                SafetyGate.setPaused(!SafetyGate.isPaused.value)
            }
            ACTION_DISCONNECT -> {
                stop(this)
                return START_NOT_STICKY
            }
        }
        startForeground(NOTIFICATION_ID, buildNotification())
        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder? = null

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
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(if (paused) "OmniArm (Paused)" else "OmniArm Ready")
            .setContentText("External Camera & 4-DOF Controller")
            .setContentIntent(openIntent)
            .setOngoing(true)
            .addAction(0, if (paused) "Resume" else "Pause", pauseIntent)
            .build()
    }
}
