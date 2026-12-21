package app.sonora.android

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.util.Log
import androidx.core.content.FileProvider
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class AppUpdater(private val context: Context) {

    private val executor = Executors.newSingleThreadExecutor()
    private val client = OkHttpClient.Builder()
        .followRedirects(true)
        .followSslRedirects(true)
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(120, TimeUnit.SECONDS)
        .build()

    @Volatile
    private var busy = false

    fun downloadAndInstall(
        apkUrl: String,
        onStatus: (status: String, percent: Int, message: String?) -> Unit
    ) {
        if (busy) return
        busy = true

        executor.execute {
            try {
                onStatus("downloading", 0, null)

                val updatesDir = File(context.cacheDir, "updates").apply { mkdirs() }
                val apkFile = File(updatesDir, "sonora-update.apk")
                if (apkFile.exists()) apkFile.delete()

                val request = Request.Builder()
                    .url(apkUrl)
                    .header("User-Agent", "Sonora-Android/${BuildConfig.VERSION_NAME}")
                    .build()

                client.newCall(request).execute().use { response ->
                    if (!response.isSuccessful) {
                        throw IllegalStateException("Error al descargar APK (HTTP ${response.code})")
                    }
                    val body = response.body ?: throw IllegalStateException("Respuesta vacía al descargar APK")
                    val totalBytes = body.contentLength()

                    body.byteStream().use { input ->
                        FileOutputStream(apkFile).use { output ->
                            val buffer = ByteArray(16 * 1024)
                            var downloaded = 0L
                            var lastReported = -1
                            while (true) {
                                val read = input.read(buffer)
                                if (read == -1) break
                                output.write(buffer, 0, read)
                                downloaded += read
                                if (totalBytes > 0) {
                                    val percent = ((downloaded * 100) / totalBytes).toInt().coerceIn(0, 100)
                                    if (percent != lastReported) {
                                        lastReported = percent
                                        onStatus("downloading", percent, null)
                                    }
                                }
                            }
                            output.flush()
                        }
                    }
                }

                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                    !context.packageManager.canRequestPackageInstalls()
                ) {
                    onStatus(
                        "permission-required",
                        100,
                        "Activa «Permitir desde esta fuente» en los ajustes de Android y vuelve a pulsar Actualizar."
                    )
                    val settingsIntent = Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:${context.packageName}")
                    ).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    context.startActivity(settingsIntent)
                    return@execute
                }

                onStatus("installing", 100, null)
                val uri = FileProvider.getUriForFile(
                    context,
                    "${context.packageName}.fileprovider",
                    apkFile
                )
                val installIntent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(installIntent)
            } catch (e: Exception) {
                Log.e(TAG, "Update failed", e)
                onStatus("error", 0, e.message ?: "No se pudo descargar o instalar la actualización.")
            } finally {
                busy = false
            }
        }
    }

    companion object {
        private const val TAG = "SonoraUpdater"
    }
}
