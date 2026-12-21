package app.sonora.android

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.util.Log
import androidx.core.app.NotificationCompat

class SonoraService : Service() {

    private var server: LocalSonoraServer? = null

    override fun onCreate() {
        super.onCreate()
        createChannel()
        val notification = buildNotification()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        } else {
            startForeground(NOTIF_ID, notification)
        }
        startServerIfNeeded()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        startServerIfNeeded()
        return START_STICKY
    }

    override fun onDestroy() {
        isRunning = false
        try {
            server?.stop()
        } catch (_: Exception) {
        }
        server = null
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun startServerIfNeeded() {
        if (server != null && server?.isAlive == true) {
            isRunning = true
            return
        }
        try {
            SonoraExtractor.ensureInitialized()
            val srv = LocalSonoraServer(applicationContext.assets, LocalSonoraServer.PORT)
            srv.start(15_000, false)
            server = srv
            isRunning = true
            Log.i(TAG, "Sonora local server started on 127.0.0.1:${LocalSonoraServer.PORT}")
            // Pre-calienta Descubrir en segundo plano para reducir la espera inicial en móvil.
            Thread {
                try {
                    SonoraExtractor.discover("", "week", 26)
                } catch (e: Exception) {
                    Log.w(TAG, "Warmup discover failed", e)
                }
            }.start()
        } catch (e: Exception) {
            Log.e(TAG, "Failed to start local server", e)
        }
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Sonora reproducción",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Mantiene activo el motor de música de Sonora en segundo plano."
                setShowBadge(false)
            }
            val nm = getSystemService(NotificationManager::class.java)
            nm?.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val pendingIntent = PendingIntent.getActivity(this, 0, openIntent, piFlags)

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Sonora")
            .setContentText("Motor de música activo en segundo plano")
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentIntent(pendingIntent)
            .setOngoing(true)
            .setSilent(true)
            .build()
    }

    companion object {
        private const val TAG = "SonoraService"
        private const val CHANNEL_ID = "sonora_playback"
        private const val NOTIF_ID = 1001

        @Volatile
        var isRunning: Boolean = false
            private set
    }
}
