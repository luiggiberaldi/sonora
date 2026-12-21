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
import android.util.Log
import android.webkit.ConsoleMessage
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var appUpdater: AppUpdater
    private val handler = Handler(Looper.getMainLooper())
    private var loaded = false

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        appUpdater = AppUpdater(applicationContext)
        requestNotificationPermissionIfNeeded()
        startSonoraService()

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#0A0B0E"))
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                mediaPlaybackRequiresUserGesture = false
                cacheMode = WebSettings.LOAD_DEFAULT
                mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                allowFileAccess = false
                setSupportZoom(false)
            }
            addJavascriptInterface(SonoraAndroidBridge(), "SonoraAndroid")
            webChromeClient = object : WebChromeClient() {
                override fun onConsoleMessage(consoleMessage: ConsoleMessage?): Boolean {
                    consoleMessage?.let {
                        Log.d("SonoraWeb", "${it.message()} (${it.sourceId()}:${it.lineNumber()})")
                    }
                    return true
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

        setContentView(webView)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack()
                } else {
                    moveTaskToBack(true)
                }
            }
        })

        waitForServerAndLoad()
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
            webView.loadUrl("http://127.0.0.1:${LocalSonoraServer.PORT}/#discover")
        } else {
            handler.postDelayed({ waitForServerAndLoad(attempts + 1) }, 150)
        }
    }

    private fun emitUpdateEvent(status: String, percent: Int, message: String?) {
        val payload = JSONObject().apply {
            put("status", status)
            put("percent", percent)
            if (message != null) put("message", message)
        }
        val script = "window.dispatchEvent(new CustomEvent('sonora:update-progress', { detail: $payload }));"
        handler.post {
            if (!isFinishing && !isDestroyed) {
                webView.evaluateJavascript(script, null)
            }
        }
    }

    inner class SonoraAndroidBridge {
        @JavascriptInterface
        fun getVersionName(): String = BuildConfig.VERSION_NAME

        @JavascriptInterface
        fun getVersionCode(): Int = BuildConfig.VERSION_CODE

        @JavascriptInterface
        fun downloadAndInstallApk(apkUrl: String, version: String) {
            if (apkUrl.isBlank()) return
            appUpdater.downloadAndInstall(apkUrl) { status, percent, message ->
                emitUpdateEvent(status, percent, message)
            }
        }

        @JavascriptInterface
        fun openExternalUrl(url: String) {
            if (url.isBlank()) return
            handler.post {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                } catch (_: Exception) {
                }
            }
        }
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }
}
