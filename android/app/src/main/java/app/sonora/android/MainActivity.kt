package app.sonora.android

import android.Manifest
import android.annotation.SuppressLint
import android.app.Dialog
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.PictureInPictureParams
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.DocumentsContract
import android.provider.Settings
import android.util.Log
import android.util.Rational
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private var customFullscreenView: View? = null
    private var customFullscreenCallback: WebChromeClient.CustomViewCallback? = null
    private var keepScreenOnRequested = false
    private val handler = Handler(Looper.getMainLooper())
    private var loaded = false
    private var pendingWebPermission: PermissionRequest? = null
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private val chatNotifHistory = ArrayDeque<Triple<String, String, Long>>()
    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val cb = filePathCallback
        filePathCallback = null
        if (cb == null) return@registerForActivityResult
        if (result.resultCode != RESULT_OK || result.data == null) {
            cb.onReceiveValue(null)
            return@registerForActivityResult
        }
        val data = result.data
        val uris = mutableListOf<Uri>()
        val clip = data?.clipData
        if (clip != null) {
            for (i in 0 until clip.itemCount) {
                clip.getItemAt(i)?.uri?.let { uris.add(it) }
            }
        } else {
            data?.data?.let { uris.add(it) }
        }
        cb.onReceiveValue(if (uris.isNotEmpty()) uris.toTypedArray() else null)
    }
    @Volatile
    private var pendingNativeAction: String = ""
    @Volatile
    private var updateDownloading = false

    inner class SonoraBridge {
        @JavascriptInterface
        fun getVersionName(): String = BuildConfig.VERSION_NAME

        @JavascriptInterface
        fun getDeviceId(): String {
            return try {
                val raw = Settings.Secure.getString(contentResolver, Settings.Secure.ANDROID_ID) ?: "unknown"
                val digest = java.security.MessageDigest.getInstance("SHA-256")
                val bytes = digest.digest("sonora-android:$raw".toByteArray(Charsets.UTF_8))
                bytes.joinToString("") { "%02x".format(it) }
            } catch (_: Exception) {
                ""
            }
        }

        @JavascriptInterface
        fun haptic(kind: String?) {
            handler.post {
                if (!::webView.isInitialized) return@post
                val code = when (kind) {
                    "success" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                        HapticFeedbackConstants.CONFIRM
                    } else {
                        HapticFeedbackConstants.VIRTUAL_KEY
                    }
                    "tick" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                        HapticFeedbackConstants.CLOCK_TICK
                    } else {
                        HapticFeedbackConstants.KEYBOARD_TAP
                    }
                    else -> HapticFeedbackConstants.KEYBOARD_TAP
                }
                webView.performHapticFeedback(code)
            }
        }

        @JavascriptInterface
        fun setKeepScreenOn(enabled: Boolean) {
            keepScreenOnRequested = enabled
            handler.post {
                if (enabled || customFullscreenView != null) {
                    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                } else {
                    window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                }
            }
        }

        @JavascriptInterface
        fun consumePendingAction(): String {
            val payload = pendingNativeAction
            pendingNativeAction = ""
            return payload
        }

        @JavascriptInterface
        fun isNativeNotificationGranted(): Boolean {
            return hasPostNotificationsPermission()
        }

        @JavascriptInterface
        fun requestNativeNotificationPermission() {
            handler.post { requestNotificationPermissionIfNeeded() }
        }

        @JavascriptInterface
        fun notifyChatMessage(sender: String?, body: String?, kind: String?) {
            val cleanSender = sender?.trim().orEmpty().ifEmpty { "Sonora Chat" }.take(40)
            val cleanBody = when {
                kind == "sticker" -> "Te envió un sticker"
                else -> body?.trim().orEmpty().ifEmpty { "Nuevo mensaje" }.take(180)
            }
            handler.post { showNativeChatNotification(cleanSender, cleanBody) }
        }

        @JavascriptInterface
        fun clearChatNotifications() {
            handler.post { dismissNativeChatNotifications() }
        }

        @JavascriptInterface
        fun openYouTubeLogin() {
            handler.post { showYouTubeLoginDialog() }
        }

        @JavascriptInterface
        fun enterPictureInPicture(): Boolean {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false
            return try {
                handler.post {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        if (::webView.isInitialized) {
                            webView.evaluateJavascript(
                                "document.body.classList.add('is-android-pip');",
                                null
                            )
                        }
                        val params = PictureInPictureParams.Builder()
                            .setAspectRatio(Rational(16, 9))
                            .build()
                        val entered = enterPictureInPictureMode(params)
                        if (!entered && ::webView.isInitialized) {
                            webView.evaluateJavascript(
                                "document.body.classList.remove('is-android-pip');",
                                null
                            )
                        }
                    }
                }
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun openExternalUrl(url: String?) {
            val clean = url?.trim().orEmpty()
            if (clean.isEmpty()) return
            handler.post {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(clean)))
                } catch (e: Exception) {
                    Log.w("SonoraBridge", "openExternalUrl failed: $clean", e)
                }
            }
        }

        @JavascriptInterface
        fun openBatteryOptimizationSettings(): Boolean {
            return try {
                handler.post {
                    try {
                        val intent = Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
                        startActivity(intent)
                    } catch (_: Exception) {
                        try {
                            val fallback = Intent(
                                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                                Uri.parse("package:$packageName")
                            )
                            startActivity(fallback)
                        } catch (e: Exception) {
                            Log.w("SonoraBridge", "Cannot open battery settings", e)
                        }
                    }
                }
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun isInPhoneCall(): Boolean {
            return try {
                val am = getSystemService(Context.AUDIO_SERVICE) as? android.media.AudioManager ?: return false
                val mode = am.mode
                mode == android.media.AudioManager.MODE_IN_CALL ||
                    mode == android.media.AudioManager.MODE_IN_COMMUNICATION ||
                    mode == android.media.AudioManager.MODE_RINGTONE ||
                    (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && mode == android.media.AudioManager.MODE_CALL_SCREENING)
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun downloadAndInstallApk(url: String?, version: String?) {
            val cleanUrl = url?.trim().orEmpty()
            if (cleanUrl.isEmpty() || updateDownloading) return

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
                dispatchUpdateEvent(
                    status = "permission-required",
                    percent = 0,
                    message = "Activa «Permitir desde esta fuente» en Android y vuelve a pulsar Actualizar."
                )
                handler.post {
                    try {
                        val settingsIntent = Intent(
                            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:$packageName")
                        )
                        startActivity(settingsIntent)
                    } catch (e: Exception) {
                        Log.w("SonoraBridge", "Cannot open unknown sources settings", e)
                    }
                }
                return
            }

            updateDownloading = true
            Thread {
                try {
                    dispatchUpdateEvent(status = "downloading", percent = 0)
                    val updatesDir = File(cacheDir, "updates").apply { mkdirs() }
                    val safeVer = (version ?: "latest").replace(Regex("[^A-Za-z0-9._-]"), "")
                    val apkFile = File(updatesDir, "Sonora-$safeVer.apk")
                    if (apkFile.exists()) apkFile.delete()

                    val req = Request.Builder()
                        .url(cleanUrl)
                        .header("User-Agent", NewPipeDownloader.USER_AGENT)
                        .build()

                    var expectedTotal = -1L
                    var totalDownloaded = 0L

                    SonoraExtractor.downloader.streamClient.newCall(req).execute().use { resp ->
                        if (!resp.isSuccessful) {
                            throw IllegalStateException("El servidor respondió HTTP ${resp.code}")
                        }
                        val body = resp.body ?: throw IllegalStateException("Descarga vacía")
                        val total = body.contentLength()
                        expectedTotal = total
                        var downloaded = 0L
                        var lastPct = -1

                        body.byteStream().use { input ->
                            FileOutputStream(apkFile).use { output ->
                                val buf = ByteArray(32 * 1024)
                                while (true) {
                                    val n = input.read(buf)
                                    if (n <= 0) break
                                    output.write(buf, 0, n)
                                    downloaded += n
                                    if (total > 0) {
                                        val pct = ((downloaded * 100L) / total).toInt().coerceIn(0, 100)
                                        if (pct != lastPct) {
                                            lastPct = pct
                                            dispatchUpdateEvent(status = "downloading", percent = pct)
                                        }
                                    }
                                }
                                output.flush()
                            }
                        }
                        totalDownloaded = downloaded
                    }

                    if (!apkFile.exists() || apkFile.length() < 100_000L || (expectedTotal > 0L && totalDownloaded != expectedTotal)) {
                        apkFile.delete()
                        throw IllegalStateException("El archivo APK descargado está incompleto. Intenta de nuevo.")
                    }

                    // Verificamos firma ZIP ('PK\x03\x04') y metadatos del paquete antes de abrir el instalador.
                    val header = ByteArray(4)
                    apkFile.inputStream().use { it.read(header) }
                    val isZip = header[0] == 0x50.toByte() && header[1] == 0x4B.toByte() &&
                        header[2] == 0x03.toByte() && header[3] == 0x04.toByte()
                    if (!isZip) {
                        apkFile.delete()
                        throw IllegalStateException("El archivo descargado no es un APK válido.")
                    }

                    val archiveInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        packageManager.getPackageArchiveInfo(
                            apkFile.absolutePath,
                            PackageManager.PackageInfoFlags.of(0)
                        )
                    } else {
                        @Suppress("DEPRECATION")
                        packageManager.getPackageArchiveInfo(apkFile.absolutePath, 0)
                    }
                    if (archiveInfo == null) {
                        apkFile.delete()
                        throw IllegalStateException("Android no pudo leer el paquete APK descargado (puede estar dañado).")
                    }
                    if (archiveInfo.packageName != packageName) {
                        apkFile.delete()
                        throw IllegalStateException("El APK descargado no corresponde a Sonora.")
                    }
                    val archiveCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        archiveInfo.longVersionCode
                    } else {
                        @Suppress("DEPRECATION")
                        archiveInfo.versionCode.toLong()
                    }
                    val installedInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        packageManager.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(0))
                    } else {
                        @Suppress("DEPRECATION")
                        packageManager.getPackageInfo(packageName, 0)
                    }
                    val installedCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                        installedInfo.longVersionCode
                    } else {
                        @Suppress("DEPRECATION")
                        installedInfo.versionCode.toLong()
                    }
                    if (archiveCode < installedCode) {
                        apkFile.delete()
                        throw IllegalStateException(
                            "El APK publicado (compilación $archiveCode) es anterior a tu versión instalada ($installedCode)."
                        )
                    }

                    dispatchUpdateEvent(status = "installing", percent = 100)
                    val contentUri = FileProvider.getUriForFile(
                        this@MainActivity,
                        "${BuildConfig.APPLICATION_ID}.fileprovider",
                        apkFile
                    )
                    val installIntent = Intent(Intent.ACTION_VIEW).apply {
                        setDataAndType(contentUri, "application/vnd.android.package-archive")
                        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    handler.post {
                        try {
                            startActivity(installIntent)
                        } catch (e: Exception) {
                            dispatchUpdateEvent(
                                status = "error",
                                percent = 0,
                                message = "No se pudo abrir el instalador: ${e.message}"
                            )
                        }
                    }
                } catch (e: Exception) {
                    Log.e("SonoraUpdater", "Update failed", e)
                    dispatchUpdateEvent(
                        status = "error",
                        percent = 0,
                        message = "Error al actualizar: ${e.message ?: "fallo de red"}"
                    )
                } finally {
                    updateDownloading = false
                }
            }.start()
        }

        @JavascriptInterface
        fun updateMedia(
            title: String?,
            artist: String?,
            artworkUrl: String?,
            playing: Boolean,
            durationSec: Double,
            positionSec: Double
        ) {
            val durMs = if (durationSec.isFinite() && durationSec > 0) (durationSec * 1000).toLong() else 0L
            val posMs = if (positionSec.isFinite() && positionSec > 0) (positionSec * 1000).toLong() else 0L
            SonoraService.instance?.updateMediaState(
                title = title ?: "Sonora",
                artist = artist ?: "Sonora",
                artworkUrl = artworkUrl ?: "",
                playing = playing,
                durationMs = durMs,
                positionMs = posMs
            )
        }
    }

    private fun dispatchCookiesChangedEvent(ok: Boolean, count: Int, message: String = "") {
        val payload = JSONObject().apply {
            put("ok", ok)
            put("cookie_count", count)
            if (message.isNotEmpty()) put("message", message)
        }.toString()
        handler.post {
            if (::webView.isInitialized) {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('sonora:cookies-changed', { detail: $payload }));",
                    null
                )
            }
        }
    }

    private fun collectYouTubeCookiesFromManager(): LinkedHashMap<String, String> {
        val cm = CookieManager.getInstance()
        try {
            cm.flush()
        } catch (_: Exception) {
        }
        val merged = LinkedHashMap<String, String>()
        // Solo leemos cookies de dominios YouTube (www.youtube.com al final para máxima prioridad).
        // NUNCA mezclamos accounts.google.com porque sobrescribe SAPISID/PSID de youtube.com
        // y provoca HTTP 403 en el segundo bloque de audio.
        val urls = listOf(
            "https://music.youtube.com",
            "https://m.youtube.com",
            "https://www.youtube.com"
        )
        for (u in urls) {
            val raw = cm.getCookie(u) ?: continue
            for (pair in raw.split(';')) {
                val eq = pair.indexOf('=')
                if (eq <= 0) continue
                val k = pair.substring(0, eq).trim()
                val v = pair.substring(eq + 1).trim()
                if (k.isNotEmpty()) merged[k] = v
            }
        }
        return merged
    }

    private fun hasAuthenticatedYouTubeCookies(cookies: Map<String, String>): Boolean {
        val hasAuth = cookies.containsKey("SAPISID") ||
            cookies.containsKey("__Secure-3PAPISID") ||
            cookies.containsKey("SID")
        return hasAuth && (cookies.containsKey("LOGIN_INFO") || cookies.containsKey("HSID") || cookies.containsKey("SSID"))
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun showYouTubeLoginDialog() {
        val dialog = Dialog(this, android.R.style.Theme_Black_NoTitleBar_Fullscreen)
        val density = resources.displayMetrics.density
        fun dp(v: Int): Int = (v * density).toInt()

        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#0A0B0E"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        val topBar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#14161E"))
            setPadding(dp(12), dp(10), dp(12), dp(10))
        }

        val titleView = TextView(this).apply {
            text = "Iniciar sesión en YouTube"
            setTextColor(Color.WHITE)
            textSize = 15f
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }

        var loginWebView: WebView? = null
        var captured = false

        fun finishWithCapture(requireAuth: Boolean): Boolean {
            if (captured) return true
            val cookies = collectYouTubeCookiesFromManager()
            if (requireAuth && !hasAuthenticatedYouTubeCookies(cookies)) {
                return false
            }
            if (cookies.isEmpty()) {
                dispatchCookiesChangedEvent(false, 0, "Primero inicia sesión con tu cuenta de Google en YouTube.")
                return false
            }
            return try {
                SonoraExtractor.downloader.initCookiesDir(filesDir)
                val count = SonoraExtractor.downloader.saveCookiesFromHeaderMap(cookies)
                SonoraExtractor.clearStreamCache()
                captured = true
                dialog.dismiss()
                dispatchCookiesChangedEvent(true, count, "Sesión de YouTube conectada ($count cookies).")
                true
            } catch (e: Exception) {
                dispatchCookiesChangedEvent(false, 0, e.message ?: "No se pudieron guardar las cookies.")
                false
            }
        }

        val saveBtn = Button(this).apply {
            text = "Guardar"
            setTextColor(Color.parseColor("#0A0B0E"))
            setBackgroundColor(Color.parseColor("#FF6B4A"))
            textSize = 13f
            setPadding(dp(12), dp(6), dp(12), dp(6))
            setOnClickListener {
                if (!finishWithCapture(requireAuth = false)) {
                    text = "Inicia sesión primero"
                }
            }
        }

        val closeBtn = Button(this).apply {
            text = "Cerrar"
            setTextColor(Color.parseColor("#D5DAE6"))
            setBackgroundColor(Color.TRANSPARENT)
            textSize = 13f
            setPadding(dp(10), dp(6), dp(8), dp(6))
            setOnClickListener { dialog.dismiss() }
        }

        topBar.addView(titleView)
        topBar.addView(saveBtn)
        topBar.addView(closeBtn)

        val wv = WebView(this).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f
            )
            setBackgroundColor(Color.parseColor("#0A0B0E"))
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                // User-Agent de Chrome móvil estándar (sin '; wv') para que Google permita iniciar sesión
                userAgentString =
                    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.200 Mobile Safari/537.36"
            }
            val cm = CookieManager.getInstance()
            cm.setAcceptCookie(true)
            cm.setAcceptThirdPartyCookies(this, true)
            webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    val u = url.orEmpty()
                    if (u.contains("youtube.com") && !u.contains("accounts.google.com")) {
                        finishWithCapture(requireAuth = true)
                    }
                }
            }
        }
        loginWebView = wv

        root.addView(topBar)
        root.addView(wv)
        dialog.setContentView(root)
        dialog.setOnDismissListener {
            try {
                loginWebView?.stopLoading()
                loginWebView?.destroy()
            } catch (_: Exception) {
            }
            loginWebView = null
        }
        dialog.show()
        wv.loadUrl("https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fm.youtube.com%2F")
    }

    private fun dispatchUpdateEvent(status: String, percent: Int, message: String = "") {
        val payload = JSONObject().apply {
            put("status", status)
            put("percent", percent)
            if (message.isNotEmpty()) put("message", message)
        }.toString()
        handler.post {
            if (::webView.isInitialized) {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('sonora:update-progress', { detail: $payload }));",
                    null
                )
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Si el usuario ya inició sesión en YouTube dentro de WebView, sincronizamos silenciosamente
        // cookies limpias de youtube.com (repara automáticamente cookies contaminadas de versiones previas).
        try {
            SonoraExtractor.downloader.initCookiesDir(filesDir)
            val ytCookies = collectYouTubeCookiesFromManager()
            if (hasAuthenticatedYouTubeCookies(ytCookies)) {
                SonoraExtractor.downloader.saveCookiesFromHeaderMap(ytCookies)
            }
        } catch (_: Exception) {
        }

        requestNotificationPermissionIfNeeded()

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#0A0B0E"))
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                mediaPlaybackRequiresUserGesture = false
                cacheMode = WebSettings.LOAD_DEFAULT
                mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                allowFileAccess = false
                setSupportZoom(false)
            }
            addJavascriptInterface(SonoraBridge(), "SonoraAndroid")
            webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(consoleMessage: ConsoleMessage?): Boolean {
                    consoleMessage?.let {
                        Log.d("SonoraWeb", "${it.message()} (${it.sourceId()}:${it.lineNumber()})")
                    }
                    return true
                }

                override fun onShowCustomView(view: View?, callback: WebChromeClient.CustomViewCallback?) {
                    if (view == null) return
                    if (customFullscreenView != null) {
                        callback?.onCustomViewHidden()
                        return
                    }
                    customFullscreenView = view
                    customFullscreenCallback = callback
                    val decor = window.decorView as? FrameLayout ?: return
                    decor.addView(
                        view,
                        FrameLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT,
                            ViewGroup.LayoutParams.MATCH_PARENT
                        )
                    )
                    requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    val controller = WindowInsetsControllerCompat(window, window.decorView)
                    controller.systemBarsBehavior =
                        WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                    controller.hide(WindowInsetsCompat.Type.systemBars())
                }

                override fun onHideCustomView() {
                    val view = customFullscreenView ?: return
                    val decor = window.decorView as? FrameLayout
                    decor?.removeView(view)
                    customFullscreenView = null
                    try {
                        customFullscreenCallback?.onCustomViewHidden()
                    } catch (_: Exception) {
                    }
                    customFullscreenCallback = null
                    requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                    val controller = WindowInsetsControllerCompat(window, window.decorView)
                    controller.show(WindowInsetsCompat.Type.systemBars())
                    if (!keepScreenOnRequested) {
                        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    }
                }

                override fun onShowFileChooser(
                    webView: WebView?,
                    filePathCallback: ValueCallback<Array<Uri>>?,
                    fileChooserParams: FileChooserParams?
                ): Boolean {
                    this@MainActivity.filePathCallback?.onReceiveValue(null)
                    this@MainActivity.filePathCallback = filePathCallback
                    val acceptTypes = fileChooserParams?.acceptTypes
                        ?.filter { it.isNotBlank() }
                        ?: emptyList()
                    val wantsImages = acceptTypes.any { it.startsWith("image/") }
                    val allowMultiple =
                        fileChooserParams?.mode == FileChooserParams.MODE_OPEN_MULTIPLE || wantsImages

                    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        if (wantsImages) {
                            type = "image/*"
                            putExtra(
                                Intent.EXTRA_MIME_TYPES,
                                arrayOf("image/webp", "image/png", "image/jpeg", "image/gif")
                            )
                            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                                // Abre en la carpeta adecuada según los WhatsApp instalados:
                                // - Normal + Business: Android/media (para elegir entre ambos)
                                // - Solo Business: carpeta de stickers de WhatsApp Business
                                // - Solo Normal: carpeta de stickers de WhatsApp normal
                                putExtra(
                                    DocumentsContract.EXTRA_INITIAL_URI,
                                    resolveWhatsAppStickersInitialUri()
                                )
                            }
                        } else {
                            type = "*/*"
                        }
                        if (allowMultiple) {
                            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
                        }
                    }

                    return try {
                        fileChooserLauncher.launch(intent)
                        true
                    } catch (e: Exception) {
                        Log.w("SonoraFileChooser", "No se pudo abrir selector de archivos", e)
                        this@MainActivity.filePathCallback?.onReceiveValue(null)
                        this@MainActivity.filePathCallback = null
                        false
                    }
                }

                override fun onPermissionRequest(request: PermissionRequest?) {
                    val req = request ?: return
                    val wantsVideo = req.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                    if (!wantsVideo) {
                        req.deny()
                        return
                    }
                    handler.post {
                        val granted = ContextCompat.checkSelfPermission(
                            this@MainActivity,
                            Manifest.permission.CAMERA
                        ) == PackageManager.PERMISSION_GRANTED
                        if (granted) {
                            req.grant(req.resources)
                        } else {
                            pendingWebPermission?.deny()
                            pendingWebPermission = req
                            ActivityCompat.requestPermissions(
                                this@MainActivity,
                                arrayOf(Manifest.permission.CAMERA),
                                101
                            )
                        }
                    }
                }
            }
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val uri = request?.url ?: return false
                    val host = uri.host ?: return false
                    if (host == "127.0.0.1" || host == "localhost") {
                        return false
                    }
                    try {
                        startActivity(Intent(Intent.ACTION_VIEW, uri))
                    } catch (_: Exception) {
                    }
                    return true
                }
            }
        }

        // Envolvemos WebView en un FrameLayout porque WebView ignora setPadding() en Android 15+ (edge-to-edge).
        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#0A0B0E"))
            addView(
                webView,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT
                )
            )
        }
        setContentView(root)

        WindowCompat.getInsetsController(window, root).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }

        ViewCompat.setOnApplyWindowInsetsListener(root) { view, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or
                    WindowInsetsCompat.Type.displayCutout() or
                    WindowInsetsCompat.Type.ime()
            )
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }
        ViewCompat.requestApplyInsets(root)

        SonoraService.mediaActionListener = { action, arg ->
            handler.post {
                val safeArg = arg?.replace("'", "") ?: ""
                val js = "window.__sonoraNativeMedia && window.__sonoraNativeMedia('$action', '$safeArg');"
                webView.evaluateJavascript(js, null)
            }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (!::webView.isInitialized) {
                    moveTaskToBack(true)
                    return
                }
                webView.evaluateJavascript(
                    "(function(){ return window.__sonoraHandleBack ? window.__sonoraHandleBack() : false; })()"
                ) { result ->
                    if (result == "true") return@evaluateJavascript
                    if (webView.canGoBack()) {
                        webView.goBack()
                    } else {
                        moveTaskToBack(true)
                    }
                }
            }
        })

        handler.post {
            startSonoraService()
            waitForServerAndLoad()
            handleIncomingIntent(intent)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent)
    }

    private fun handleIncomingIntent(incoming: Intent?) {
        if (incoming == null) return
        val action = incoming.action ?: return
        var payloadObj: JSONObject? = null

        if (action == Intent.ACTION_VIEW) {
            val uri = incoming.data
            if (uri != null && uri.scheme == "sonora" && uri.host == "shortcut" && uri.lastPathSegment == "chat") {
                dismissNativeChatNotifications()
            }
        }
        if (action == Intent.ACTION_SEND && incoming.type == "text/plain") {
            val sharedText = incoming.getStringExtra(Intent.EXTRA_TEXT)?.trim().orEmpty()
            val sharedSubject = incoming.getStringExtra(Intent.EXTRA_SUBJECT)?.trim().orEmpty()
            if (sharedText.isNotEmpty() || sharedSubject.isNotEmpty()) {
                payloadObj = JSONObject().apply {
                    put("type", "share")
                    put("text", sharedText)
                    put("subject", sharedSubject)
                }
            }
        } else if (action == Intent.ACTION_VIEW) {
            val uri = incoming.data
            if (uri != null && uri.scheme == "sonora" && uri.host == "shortcut") {
                val target = uri.lastPathSegment?.trim().orEmpty()
                if (target.isNotEmpty()) {
                    payloadObj = JSONObject().apply {
                        put("type", "shortcut")
                        put("target", target)
                    }
                }
            }
        }

        if (payloadObj != null) {
            val jsonStr = payloadObj.toString()
            pendingNativeAction = jsonStr
            handler.post {
                if (::webView.isInitialized && loaded) {
                    webView.evaluateJavascript(
                        "window.__sonoraHandleNativeAction && window.__sonoraHandleNativeAction($jsonStr);",
                        null
                    )
                }
            }
        }
    }

    private fun startSonoraService() {
        val intent = Intent(this, SonoraService::class.java)
        ContextCompat.startForegroundService(this, intent)
    }

    private fun hasPostNotificationsPermission(): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            true
        }
    }

    private fun ensureChatNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java) ?: return
            if (nm.getNotificationChannel(CHAT_CHANNEL_ID) != null) return
            val channel = NotificationChannel(
                CHAT_CHANNEL_ID,
                "Sonora Chat",
                NotificationManager.IMPORTANCE_HIGH
            ).apply {
                description = "Mensajes y stickers recibidos en Sala Sonora."
                setShowBadge(true)
            }
            nm.createNotificationChannel(channel)
        }
    }

    private fun showNativeChatNotification(sender: String, body: String) {
        if (!hasPostNotificationsPermission()) return
        ensureChatNotificationChannel()
        val now = System.currentTimeMillis()
        synchronized(chatNotifHistory) {
            chatNotifHistory.addLast(Triple(sender, body, now))
            while (chatNotifHistory.size > 6) {
                chatNotifHistory.removeFirst()
            }
        }

        val openChatIntent = Intent(this, MainActivity::class.java).apply {
            action = Intent.ACTION_VIEW
            data = Uri.parse("sonora://shortcut/chat")
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val contentPi = PendingIntent.getActivity(
            this,
            CHAT_NOTIF_ID,
            openChatIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val me = Person.Builder().setName("Tú").build()
        val style = NotificationCompat.MessagingStyle(me)
            .setConversationTitle("Sonora Chat")
            .setGroupConversation(true)

        synchronized(chatNotifHistory) {
            for ((msgSender, msgBody, msgTime) in chatNotifHistory) {
                val person = Person.Builder().setName(msgSender).build()
                style.addMessage(msgBody, msgTime, person)
            }
        }

        val notif = NotificationCompat.Builder(this, CHAT_CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle("Sonora Chat · $sender")
            .setContentText(body)
            .setStyle(style)
            .setColor(Color.parseColor("#FF6B4A"))
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setAutoCancel(true)
            .setContentIntent(contentPi)
            .build()

        try {
            val nm = getSystemService(NotificationManager::class.java)
            nm?.notify(CHAT_NOTIF_ID, notif)
        } catch (e: Exception) {
            Log.w("SonoraChatNotif", "No se pudo mostrar notificación de chat", e)
        }
    }

    private fun dismissNativeChatNotifications() {
        synchronized(chatNotifHistory) {
            chatNotifHistory.clear()
        }
        try {
            val nm = getSystemService(NotificationManager::class.java)
            nm?.cancel(CHAT_NOTIF_ID)
        } catch (_: Exception) {
            /* noop */
        }
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.POST_NOTIFICATIONS), 100)
            }
        }
    }

    private fun isPackageInstalled(packageName: String): Boolean {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                packageManager.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                packageManager.getPackageInfo(packageName, 0)
            }
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun resolveWhatsAppStickersInitialUri(): Uri {
        val hasNormal = isPackageInstalled("com.whatsapp")
        val hasBusiness = isPackageInstalled("com.whatsapp.w4b")
        val docId = when {
            hasNormal && hasBusiness -> "primary%3AAndroid%2Fmedia"
            hasBusiness -> "primary%3AAndroid%2Fmedia%2Fcom.whatsapp.w4b%2FWhatsApp%20Business%2FMedia%2FWhatsApp%20Business%20Stickers"
            else -> "primary%3AAndroid%2Fmedia%2Fcom.whatsapp%2FWhatsApp%2FMedia%2FWhatsApp%20Stickers"
        }
        return Uri.parse("content://com.android.externalstorage.documents/document/$docId")
    }

    private fun waitForServerAndLoad(attempts: Int = 0) {
        if (loaded) return
        if (SonoraService.isRunning || attempts >= 20) {
            loaded = true
            // localhost es Secure Context en Android WebView (habilita Cache API para descargas offline).
            webView.loadUrl("http://localhost:${LocalSonoraServer.PORT}/#discover")
        } else {
            handler.postDelayed({ waitForServerAndLoad(attempts + 1) }, 150)
        }
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == 101) {
            val req = pendingWebPermission
            pendingWebPermission = null
            val ok = grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
            if (req != null) {
                if (ok) req.grant(req.resources) else req.deny()
            }
        }
    }

    override fun onPictureInPictureModeChanged(
        isInPictureInPictureMode: Boolean,
        newConfig: Configuration
    ) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        if (::webView.isInitialized) {
            val active = if (isInPictureInPictureMode) "true" else "false"
            webView.evaluateJavascript(
                "document.body.classList.toggle('is-android-pip', $active);" +
                    "if($active){document.getElementById('vwOverlayQMenu')?.setAttribute('hidden','');" +
                    "document.getElementById('vwQMenuBackdrop')?.setAttribute('hidden','');}",
                null
            )
        }
        if (isInPictureInPictureMode) {
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else if (!keepScreenOnRequested && customFullscreenView == null) {
            window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
    }

    override fun onDestroy() {
        pendingWebPermission?.deny()
        pendingWebPermission = null
        SonoraService.mediaActionListener = null
        handler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    companion object {
        private const val CHAT_CHANNEL_ID = "sonora_chat"
        private const val CHAT_NOTIF_ID = 1002
    }
}
