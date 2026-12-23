package app.sonora.android

import okhttp3.OkHttpClient
import okhttp3.RequestBody.Companion.toRequestBody
import org.schabi.newpipe.extractor.downloader.Downloader
import org.schabi.newpipe.extractor.downloader.Request
import org.schabi.newpipe.extractor.downloader.Response
import org.schabi.newpipe.extractor.exceptions.ReCaptchaException
import java.io.File
import java.io.IOException
import java.net.URI
import java.util.concurrent.TimeUnit

class NewPipeDownloader : Downloader() {

    private val cookieLock = Any()
    @Volatile
    private var cookiesFile: File? = null
    @Volatile
    private var youtubeCookieHeader: String = ""
    @Volatile
    private var cookieCount: Int = 0

    fun initCookiesDir(dir: File) {
        synchronized(cookieLock) {
            val file = File(dir, "cookies.txt")
            cookiesFile = file
            if (file.isFile) {
                try {
                    applyCookiesContentLocked(file.readText(Charsets.UTF_8))
                } catch (_: Exception) {
                    youtubeCookieHeader = ""
                    cookieCount = 0
                }
            }
        }
    }

    fun hasCookies(): Boolean = cookieCount > 0 && youtubeCookieHeader.isNotEmpty()

    fun getCookieCount(): Int = cookieCount

    fun saveCookiesTxt(content: String): Int {
        synchronized(cookieLock) {
            val parsed = parseNetscapeCookies(content)
            if (parsed.isEmpty()) {
                throw IllegalArgumentException("El archivo no contiene cookies válidas de YouTube (formato Netscape cookies.txt).")
            }
            val file = cookiesFile
            if (file != null) {
                file.parentFile?.mkdirs()
                file.writeText(content, Charsets.UTF_8)
            }
            youtubeCookieHeader = parsed.entries.joinToString("; ") { "${it.key}=${it.value}" }
            cookieCount = parsed.size
            return cookieCount
        }
    }

    fun saveCookiesFromHeaderMap(cookies: Map<String, String>): Int {
        synchronized(cookieLock) {
            val clean = LinkedHashMap<String, String>()
            for ((rawK, rawV) in cookies) {
                val k = rawK.trim()
                val v = rawV.trim()
                if (k.isNotEmpty() && !k.contains(';') && !v.contains('\r') && !v.contains('\n')) {
                    clean[k] = v
                }
            }
            if (clean.isEmpty()) {
                throw IllegalArgumentException("No se detectaron cookies de sesión de YouTube.")
            }
            // Guardamos en formato Netscape estándar para máxima compatibilidad y persistencia
            val sb = StringBuilder("# Netscape HTTP Cookie File\n")
            val farExpiry = (System.currentTimeMillis() / 1000L) + 365L * 24L * 3600L
            for ((k, v) in clean) {
                sb.append(".youtube.com\tTRUE\t/\tTRUE\t").append(farExpiry).append('\t').append(k).append('\t').append(v).append('\n')
            }
            val file = cookiesFile
            if (file != null) {
                file.parentFile?.mkdirs()
                file.writeText(sb.toString(), Charsets.UTF_8)
            }
            youtubeCookieHeader = clean.entries.joinToString("; ") { "${it.key}=${it.value}" }
            cookieCount = clean.size
            return cookieCount
        }
    }

    fun clearCookies() {
        synchronized(cookieLock) {
            youtubeCookieHeader = ""
            cookieCount = 0
            try {
                cookiesFile?.let { if (it.exists()) it.delete() }
            } catch (_: Exception) {
            }
        }
    }

    fun getCookieHeaderForUrl(url: String): String {
        val header = youtubeCookieHeader
        if (header.isEmpty()) return ""
        val host = try {
            URI(url).host?.lowercase().orEmpty()
        } catch (_: Exception) {
            ""
        }
        return if (
            host.endsWith("youtube.com") ||
            host.endsWith("youtu.be") ||
            host.endsWith("googlevideo.com") ||
            host.endsWith("google.com")
        ) {
            header
        } else {
            ""
        }
    }

    private fun applyCookiesContentLocked(content: String) {
        val parsed = parseNetscapeCookies(content)
        youtubeCookieHeader = parsed.entries.joinToString("; ") { "${it.key}=${it.value}" }
        cookieCount = parsed.size
    }

    private fun parseNetscapeCookies(content: String): LinkedHashMap<String, String> {
        val map = LinkedHashMap<String, String>()
        val nowSec = System.currentTimeMillis() / 1000L
        for (rawLine in content.lineSequence()) {
            var line = rawLine.trim()
            if (line.isEmpty()) continue
            if (line.startsWith("#HttpOnly_")) {
                line = line.removePrefix("#HttpOnly_")
            } else if (line.startsWith("#")) {
                continue
            }
            val parts = line.split('\t')
            if (parts.size < 7) continue
            val domain = parts[0].trim().lowercase().trimStart('.')
            val isYtOrGoogle =
                domain.endsWith("youtube.com") ||
                domain.endsWith("youtu.be") ||
                domain.endsWith("googlevideo.com") ||
                domain.endsWith("google.com")
            if (!isYtOrGoogle) continue
            val expiry = parts[4].trim().toLongOrNull() ?: 0L
            if (expiry in 1 until nowSec) continue
            val name = parts[5].trim()
            val value = parts[6].trim()
            if (name.isNotEmpty() && !name.contains(';') && !value.contains('\r') && !value.contains('\n')) {
                map[name] = value
            }
        }
        return map
    }

    val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(12, TimeUnit.SECONDS)
        .writeTimeout(12, TimeUnit.SECONDS)
        .followRedirects(true)
        .build()

    val streamClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(90, TimeUnit.SECONDS)
        .writeTimeout(60, TimeUnit.SECONDS)
        .followRedirects(true)
        .build()

    @Throws(IOException::class, ReCaptchaException::class)
    override fun execute(request: Request): Response {
        val method = request.httpMethod()
        val url = request.url()
        val data = request.dataToSend()

        val body = when {
            data != null -> data.toRequestBody(null)
            method.equals("POST", ignoreCase = true) || method.equals("PUT", ignoreCase = true) ->
                ByteArray(0).toRequestBody(null)
            else -> null
        }

        val builder = okhttp3.Request.Builder()
            .method(method, body)
            .url(url)
            .header("User-Agent", USER_AGENT)

        var existingCookie = ""
        for ((headerName, headerValues) in request.headers()) {
            if (headerName.equals("Cookie", ignoreCase = true)) {
                existingCookie = headerValues.joinToString("; ")
                continue
            }
            builder.removeHeader(headerName)
            for (value in headerValues) {
                builder.addHeader(headerName, value)
            }
        }

        val savedCookie = getCookieHeaderForUrl(url)
        val mergedCookie = when {
            savedCookie.isNotEmpty() && existingCookie.isNotEmpty() -> "$savedCookie; $existingCookie"
            savedCookie.isNotEmpty() -> savedCookie
            else -> existingCookie
        }
        if (mergedCookie.isNotEmpty()) {
            builder.header("Cookie", mergedCookie)
        }

        client.newCall(builder.build()).execute().use { resp ->
            if (resp.code == 429) {
                throw ReCaptchaException("reCaptcha Challenge requested", url)
            }
            val bodyString = resp.body?.string() ?: ""
            val latestUrl = resp.request.url.toString()
            return Response(
                resp.code,
                resp.message,
                resp.headers.toMultimap(),
                bodyString,
                latestUrl
            )
        }
    }

    companion object {
        const val USER_AGENT =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    }
}
