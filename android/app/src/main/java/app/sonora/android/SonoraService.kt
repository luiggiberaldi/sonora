package app.sonora.android

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.AudioManager
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.media.app.NotificationCompat.MediaStyle
import okhttp3.Request
import java.util.concurrent.Executors

class SonoraService : Service() {

    private var server: LocalSonoraServer? = null
    private lateinit var mediaSession: MediaSessionCompat
    private val artExecutor = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())
    private var noisyReceiverRegistered = false
    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private val releaseLocksRunnable = Runnable {
        if (!currentPlaying) {
            releasePlaybackLocks()
            refreshNotification()
        }
    }

    private val becomingNoisyReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY && currentPlaying) {
                dispatchMediaAction("pause")
            }
        }
    }

    private var currentTitle: String = "Sonora"
    private var currentArtist: String = "Música sin anuncios"
    private var currentArtworkUrl: String = ""
    private var currentArtwork: Bitmap? = null
    private var artworkToken: Long = 0L
    private var currentPlaying: Boolean = false
    private var currentDurationMs: Long = 0L
    private var currentPositionMs: Long = 0L

    override fun onCreate() {
        super.onCreate()
        instance = this
        createChannel()
        initMediaSession()
        registerNoisyReceiver()
        val notification = buildNotification()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        } else {
            startForeground(NOTIF_ID, notification)
        }
        SonoraExtractor.downloader.initCookiesDir(filesDir)
        Thread { startServerIfNeeded() }.start()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_PREV -> dispatchMediaAction("prev")
            ACTION_TOGGLE -> dispatchMediaAction("toggle")
            ACTION_NEXT -> dispatchMediaAction("next")
            else -> startServerIfNeeded()
        }
        return START_STICKY
    }

    override fun onDestroy() {
        isRunning = false
        instance = null
        mainHandler.removeCallbacks(releaseLocksRunnable)
        releasePlaybackLocks()
        unregisterNoisyReceiver()
        try {
            mediaSession.isActive = false
            mediaSession.release()
        } catch (_: Exception) {
        }
        try {
            server?.stop()
        } catch (_: Exception) {
        }
        artExecutor.shutdownNow()
        server = null
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun acquirePlaybackLocks() {
        mainHandler.removeCallbacks(releaseLocksRunnable)
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
            if (pm != null) {
                val wl = wakeLock ?: pm.newWakeLock(
                    PowerManager.PARTIAL_WAKE_LOCK,
                    "Sonora::PlaybackWakeLock"
                ).apply {
                    setReferenceCounted(false)
                    wakeLock = this
                }
                wl.acquire(WAKE_LOCK_TIMEOUT_MS)
            }
        } catch (e: Exception) {
            Log.w(TAG, "WakeLock acquire failed", e)
        }
        try {
            val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
            if (wm != null) {
                val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                } else {
                    @Suppress("DEPRECATION")
                    WifiManager.WIFI_MODE_FULL_HIGH_PERF
                }
                val wfl = wifiLock ?: wm.createWifiLock(mode, "Sonora::PlaybackWifiLock").apply {
                    setReferenceCounted(false)
                    wifiLock = this
                }
                if (!wfl.isHeld) {
                    wfl.acquire()
                }
            }
        } catch (e: Exception) {
            Log.w(TAG, "WifiLock acquire failed", e)
        }
    }

    private fun scheduleReleasePlaybackLocks() {
        mainHandler.removeCallbacks(releaseLocksRunnable)
        mainHandler.postDelayed(releaseLocksRunnable, LOCK_RELEASE_GRACE_MS)
    }

    private fun releasePlaybackLocks() {
        try {
            wakeLock?.let { if (it.isHeld) it.release() }
        } catch (_: Exception) {
        }
        try {
            wifiLock?.let { if (it.isHeld) it.release() }
        } catch (_: Exception) {
        }
    }

    private fun initMediaSession() {
        mediaSession = MediaSessionCompat(this, "SonoraMediaSession").apply {
            setCallback(object : MediaSessionCompat.Callback() {
                override fun onPlay() = dispatchMediaAction("play")
                override fun onPause() = dispatchMediaAction("pause")
                override fun onSkipToNext() = dispatchMediaAction("next")
                override fun onSkipToPrevious() = dispatchMediaAction("prev")
                override fun onSeekTo(pos: Long) = dispatchMediaAction("seek", (pos / 1000.0).toString())
            })
            isActive = true
        }
        syncPlaybackState()
    }

    fun updateMediaState(
        title: String,
        artist: String,
        artworkUrl: String,
        playing: Boolean,
        durationMs: Long,
        positionMs: Long
    ) {
        mainHandler.post {
            currentTitle = title.ifBlank { "Sonora" }
            currentArtist = artist.ifBlank { "Sonora" }
            currentPlaying = playing
            currentDurationMs = durationMs.coerceAtLeast(0L)
            currentPositionMs = positionMs.coerceAtLeast(0L)

            if (playing) {
                acquirePlaybackLocks()
            } else {
                scheduleReleasePlaybackLocks()
            }

            if (artworkUrl.isNotBlank() && artworkUrl != currentArtworkUrl) {
                currentArtworkUrl = artworkUrl
                currentArtwork = null
                val token = ++artworkToken
                fetchArtworkAsync(artworkUrl, token)
            } else if (artworkUrl.isBlank()) {
                currentArtworkUrl = ""
                currentArtwork = null
                artworkToken++
            }

            syncMetadata()
            syncPlaybackState()
            refreshNotification()
        }
    }

    private fun fetchArtworkAsync(url: String, token: Long) {
        artExecutor.execute {
            try {
                val req = Request.Builder()
                    .url(url)
                    .header("User-Agent", NewPipeDownloader.USER_AGENT)
                    .build()
                SonoraExtractor.downloader.client.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) return@execute
                    val bytes = resp.body?.bytes() ?: return@execute
                    val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size) ?: return@execute
                    mainHandler.post {
                        if (token == artworkToken && currentArtworkUrl == url) {
                            currentArtwork = bmp
                            syncMetadata()
                            refreshNotification()
                        }
                    }
                }
            } catch (e: Exception) {
                Log.w(TAG, "Artwork fetch failed: $url", e)
            }
        }
    }

    private fun syncMetadata() {
        val builder = MediaMetadataCompat.Builder()
            .putString(MediaMetadataCompat.METADATA_KEY_TITLE, currentTitle)
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, currentArtist)
            .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, "Sonora")
            .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, currentDurationMs)
        currentArtwork?.let {
            builder.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, it)
            builder.putBitmap(MediaMetadataCompat.METADATA_KEY_ART, it)
        }
        mediaSession.setMetadata(builder.build())
    }

    private fun syncPlaybackState() {
        val state = if (currentPlaying) PlaybackStateCompat.STATE_PLAYING else PlaybackStateCompat.STATE_PAUSED
        val actions = PlaybackStateCompat.ACTION_PLAY or
            PlaybackStateCompat.ACTION_PAUSE or
            PlaybackStateCompat.ACTION_PLAY_PAUSE or
            PlaybackStateCompat.ACTION_SKIP_TO_NEXT or
            PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS or
            PlaybackStateCompat.ACTION_SEEK_TO
        val playbackState = PlaybackStateCompat.Builder()
            .setActions(actions)
            .setState(state, currentPositionMs, if (currentPlaying) 1.0f else 0.0f)
            .build()
        mediaSession.setPlaybackState(playbackState)
    }

    private fun refreshNotification() {
        try {
            val nm = getSystemService(NotificationManager::class.java)
            nm?.notify(NOTIF_ID, buildNotification())
        } catch (e: Exception) {
            Log.w(TAG, "Notification update failed", e)
        }
    }

    @Synchronized
    private fun startServerIfNeeded() {
        if (server != null && server?.isAlive == true) {
            isRunning = true
            return
        }
        try {
            SonoraExtractor.ensureInitialized()
            val srv = LocalSonoraServer(applicationContext.assets, LocalSonoraServer.PORT, applicationContext)
            srv.start(15_000, false)
            server = srv
            isRunning = true
            Log.i(TAG, "Sonora local server started on 127.0.0.1:${LocalSonoraServer.PORT}")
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

    private fun registerNoisyReceiver() {
        if (noisyReceiverRegistered) return
        try {
            val filter = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                registerReceiver(becomingNoisyReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                @Suppress("DEPRECATION")
                registerReceiver(becomingNoisyReceiver, filter)
            }
            noisyReceiverRegistered = true
        } catch (e: Exception) {
            Log.w(TAG, "Noisy receiver registration failed", e)
        }
    }

    private fun unregisterNoisyReceiver() {
        if (!noisyReceiverRegistered) return
        try {
            unregisterReceiver(becomingNoisyReceiver)
        } catch (_: Exception) {
        } finally {
            noisyReceiverRegistered = false
        }
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Sonora reproducción",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Controles de reproducción de Sonora y motor de audio."
                setShowBadge(false)
            }
            val nm = getSystemService(NotificationManager::class.java)
            nm?.createNotificationChannel(channel)
        }
    }

    private fun servicePendingIntent(action: String, reqCode: Int): PendingIntent {
        val intent = Intent(this, SonoraService::class.java).apply { this.action = action }
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        return PendingIntent.getService(this, reqCode, intent, flags)
    }

    private fun buildNotification(): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val pendingIntent = PendingIntent.getActivity(this, 0, openIntent, piFlags)

        val playPauseIcon = if (currentPlaying) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play
        val playPauseLabel = if (currentPlaying) "Pausar" else "Reproducir"

        val builder = NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(currentTitle)
            .setContentText(currentArtist)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentIntent(pendingIntent)
            .setOngoing(currentPlaying || wakeLock?.isHeld == true)
            .setSilent(true)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .addAction(android.R.drawable.ic_media_previous, "Anterior", servicePendingIntent(ACTION_PREV, 1))
            .addAction(playPauseIcon, playPauseLabel, servicePendingIntent(ACTION_TOGGLE, 2))
            .addAction(android.R.drawable.ic_media_next, "Siguiente", servicePendingIntent(ACTION_NEXT, 3))
            .setStyle(
                MediaStyle()
                    .setMediaSession(mediaSession.sessionToken)
                    .setShowActionsInCompactView(0, 1, 2)
            )

        currentArtwork?.let { builder.setLargeIcon(it) }
        return builder.build()
    }

    companion object {
        private const val TAG = "SonoraService"
        private const val CHANNEL_ID = "sonora_playback"
        private const val NOTIF_ID = 1001
        private const val WAKE_LOCK_TIMEOUT_MS = 4L * 60L * 60L * 1000L
        private const val LOCK_RELEASE_GRACE_MS = 8_000L

        private const val ACTION_PREV = "app.sonora.android.PREV"
        private const val ACTION_TOGGLE = "app.sonora.android.TOGGLE"
        private const val ACTION_NEXT = "app.sonora.android.NEXT"

        @Volatile
        var isRunning: Boolean = false
            private set

        @Volatile
        var instance: SonoraService? = null
            private set

        @Volatile
        var mediaActionListener: ((String, String?) -> Unit)? = null

        private fun dispatchMediaAction(action: String, arg: String? = null) {
            mediaActionListener?.invoke(action, arg)
        }
    }
}
