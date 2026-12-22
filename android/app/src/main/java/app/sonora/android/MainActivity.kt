package app.sonora.android

import android.Manifest
import android.annotation.SuppressLint
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Log
import android.view.HapticFeedbackConstants
import android.view.WindowManager
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private val handler = Handler(Looper.getMainLooper())
    private var loaded = false
    private var pendingWebPermission: PermissionRequest? = null
    @Volatile
    private var pendingNativeAction: String = ""
    @Volatile
    private var updateDownloading = false

    inner class SonoraBridge {
        @JavascriptInterface
        fun getVersionName(): String = BuildConfig.VERSION_NAME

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
            handler.post {
                if (enabled) {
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

                    SonoraExtractor.downloader.streamClient.newCall(req).execute().use { resp ->
                        if (!resp.isSuccessful) {
                            throw IllegalStateException("El servidor respondió HTTP ${resp.code}")
                        }
                        val body = resp.body ?: throw IllegalStateException("Descarga vacía")
                        val total = body.contentLength()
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
                    }

                    if (!apkFile.exists() || apkFile.length() < 100_000L) {
                        throw IllegalStateException("El archivo APK descargado está incompleto.")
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

    override fun onDestroy() {
        pendingWebPermission?.deny()
        pendingWebPermission = null
        SonoraService.mediaActionListener = null
        handler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }
}
