package app.sonora.android

import android.content.ContentValues
import android.content.Context
import android.content.res.AssetManager
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.util.Log
import fi.iki.elonen.NanoHTTPD
import okhttp3.FormBody
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.Inet4Address
import java.net.NetworkInterface
import java.security.SecureRandom
import java.util.ArrayDeque
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.Future

class LocalSonoraServer(
    private val assets: AssetManager?,
    port: Int = PORT,
    private val appContext: Context? = null
) : NanoHTTPD(port) {

    override fun serve(session: IHTTPSession): Response {
        val uri = session.uri ?: "/"
        val method = session.method

        if (method == Method.OPTIONS) {
            return withCors(newFixedLengthResponse(Response.Status.NO_CONTENT, MIME_PLAINTEXT, ""))
        }

        return try {
            when {
                uri == "/api/health" -> handleHealth()
                uri == "/api/discover" -> handleDiscover(session)
                uri == "/api/suggest" -> handleSuggest(session)
                uri == "/api/collection" -> handleCollection(session)
                uri == "/api/artist" -> handleArtist(session)
                uri == "/api/search" -> handleSearch(session)
                uri == "/api/related" -> handleRelated(session)
                uri == "/api/prefetch" -> handleAudioInfo(session)
                uri == "/api/audio-info" -> handleAudioInfo(session)
                uri == "/api/offline/save-file" && method == Method.POST -> handleOfflineSaveFile(session)
                uri == "/api/backup" && method == Method.POST -> handleBackupCreate(session)
                uri == "/api/translate-lyrics" && method == Method.POST -> handleTranslateLyrics(session)
                uri.startsWith("/api/backup/") && method == Method.GET -> handleBackupGet(uri.removePrefix("/api/backup/"))
                uri.startsWith("/api/transfer/relay/") && method == Method.POST -> handleTransferRelayUpload(session, uri.removePrefix("/api/transfer/relay/"))
                uri.startsWith("/api/transfer/relay/") && method == Method.GET -> handleTransferRelayDownload(uri.removePrefix("/api/transfer/relay/"))
                uri == "/api/cookies/status" -> handleCookiesStatus()
                uri == "/api/cookies/upload" && method == Method.POST -> handleCookiesUpload(session)
                uri == "/api/cookies/clear" && method == Method.POST -> handleCookiesClear()
                uri == "/api/video/discover" -> handleVideoDiscover(session)
                uri == "/api/video/search" -> handleVideoSearch(session)
                uri == "/api/video/related" -> handleVideoRelated(session)
                uri == "/api/video/channel" -> handleVideoChannel(session)
                uri == "/api/video/channel-feed" -> handleVideoChannelFeed(session)
                uri == "/api/video/comments" -> handleVideoComments(session)
                uri == "/api/video/info" -> handleVideoInfo(session)
                uri == "/api/video/stream" -> handleVideoStream(session)
                uri == "/api/stream" -> handleStream(session)
                uri == "/sw.js" -> newFixedLengthResponse(
                    Response.Status.OK,
                    "application/javascript",
                    "self.addEventListener('install', () => self.skipWaiting()); self.addEventListener('activate', () => self.clients.claim());"
                )
                else -> handleStatic(uri)
            }
        } catch (e: Exception) {
            Log.e(TAG, "Error handling $uri", e)
            jsonError(Response.Status.INTERNAL_ERROR, e.message ?: "Error interno en el motor local.")
        }
    }

    private fun handleHealth(): Response {
        val json = JSONObject().apply {
            put("ok", true)
            put("version", "${BuildConfig.VERSION_NAME}-android")
            put("yt_dlp", "NewPipeExtractor 0.27.1")
            put("ffmpeg", true)
            put("cookies", SonoraExtractor.downloader.hasCookies())
            put("visitorSource", SonoraExtractor.lastVisitorSource)
            if (lastStreamError.isNotEmpty()) {
                put("lastStreamError", lastStreamError)
            }
            put("sources", JSONArray().put("youtube"))
        }
        return jsonOk(json)
    }

    private fun handleDiscover(session: IHTTPSession): Response {
        val params = session.parameters
        val genre = params["genre"]?.firstOrNull().orEmpty()
        val timeRange = params["time"]?.firstOrNull() ?: "week"
        val limit = params["limit"]?.firstOrNull()?.toIntOrNull() ?: 26

        return try {
            val (cached, items) = SonoraExtractor.discover(genre, timeRange, limit)
            val json = JSONObject().apply {
                put("source", "youtube")
                put("genre", genre)
                put("time", timeRange)
                put("cached", cached)
                put("results", SonoraExtractor.tracksToJsonArray(items))
            }
            jsonOk(json)
        } catch (e: Exception) {
            Log.w(TAG, "Discover failed", e)
            jsonError(Response.Status.INTERNAL_ERROR, "No se pudieron cargar tendencias de YouTube: ${e.message}")
        }
    }

    private fun handleSuggest(session: IHTTPSession): Response {
        val query = session.parameters["q"]?.firstOrNull().orEmpty().trim()
        if (query.isEmpty()) {
            return jsonOk(JSONObject().put("query", "").put("suggestions", JSONArray()))
        }
        return try {
            val (cached, items) = YouTubeMusicSearch.suggest(query)
            val arr = JSONArray()
            items.forEach { arr.put(it) }
            jsonOk(JSONObject().apply {
                put("query", query)
                put("cached", cached)
                put("suggestions", arr)
            })
        } catch (e: Exception) {
            Log.d(TAG, "Suggest failed ($query)", e)
            jsonOk(JSONObject().put("query", query).put("cached", false).put("suggestions", JSONArray()))
        }
    }

    private fun handleCollection(session: IHTTPSession): Response {
        val id = session.parameters["id"]?.firstOrNull().orEmpty().trim()
        if (id.isEmpty()) {
            return jsonError(Response.Status.BAD_REQUEST, "Falta el identificador de álbum o playlist.")
        }
        return try {
            val (cached, data) = YouTubeMusicSearch.browseCollection(id)
            data.put("cached", cached)
            jsonOk(data)
        } catch (e: Exception) {
            Log.w(TAG, "Collection browse failed ($id)", e)
            jsonError(Response.Status.INTERNAL_ERROR, "No se pudo cargar este álbum o playlist.")
        }
    }

    private fun handleArtist(session: IHTTPSession): Response {
        val name = session.parameters["name"]?.firstOrNull().orEmpty().trim()
        if (name.isEmpty()) {
            return jsonError(Response.Status.BAD_REQUEST, "Falta el nombre del artista.")
        }
        return try {
            val (cached, data) = YouTubeMusicSearch.browseArtist(name)
            data.put("cached", cached)
            jsonOk(data)
        } catch (e: Exception) {
            Log.w(TAG, "Artist browse failed ($name)", e)
            jsonError(Response.Status.INTERNAL_ERROR, "No se pudo cargar la página del artista.")
        }
    }

    private fun handleSearch(session: IHTTPSession): Response {
        val params = session.parameters
        val source = params["source"]?.firstOrNull()?.lowercase().orEmpty().ifEmpty { "youtube" }
        val query = params["q"]?.firstOrNull().orEmpty().trim()
        val filter = params["filter"]?.firstOrNull()?.lowercase().orEmpty().ifEmpty { "all" }
        val continuation = params["continuation"]?.firstOrNull().orEmpty().trim()
        val limit = params["limit"]?.firstOrNull()?.toIntOrNull() ?: 20

        if (source != "youtube" && source != "soundcloud") {
            return jsonError(Response.Status.BAD_REQUEST, "Fuente no válida. Usa youtube o soundcloud.")
        }
        if (query.isEmpty() && continuation.isEmpty()) {
            return jsonError(Response.Status.BAD_REQUEST, "Escribe algo para buscar.")
        }

        if (source == "youtube") {
            try {
                val (cached, ytm) = YouTubeMusicSearch.search(query, filter, limit, continuation)
                val resLen = ytm.optJSONArray("results")?.length() ?: 0
                val colLen = ytm.optJSONArray("collections")?.length() ?: 0
                if (resLen > 0 || colLen > 0 || continuation.isNotEmpty() || filter == "albums" || filter == "playlists") {
                    ytm.put("source", source)
                    ytm.put("query", query)
                    ytm.put("filter", filter)
                    ytm.put("cached", cached)
                    return jsonOk(ytm)
                }
            } catch (e: Exception) {
                Log.w(TAG, "InnerTube search failed ($query / $filter), falling back to NewPipe", e)
                if (continuation.isNotEmpty() || filter == "albums" || filter == "playlists") {
                    return jsonOk(JSONObject().apply {
                        put("source", source)
                        put("query", query)
                        put("filter", filter)
                        put("cached", false)
                        put("results", JSONArray())
                        put("collections", JSONArray())
                        put("topResult", JSONObject.NULL)
                        put("didYouMean", "")
                        put("continuation", "")
                        put("engine", "ytmusic")
                    })
                }
            }
        }

        return try {
            val (cached, items) = SonoraExtractor.search(source, query, limit)
            val json = JSONObject().apply {
                put("source", source)
                put("query", query)
                put("filter", filter)
                put("cached", cached)
                put("results", SonoraExtractor.tracksToJsonArray(items))
                put("collections", JSONArray())
                put("topResult", JSONObject.NULL)
                put("didYouMean", "")
                put("continuation", "")
                put("engine", "newpipe")
            }
            jsonOk(json)
        } catch (e: Exception) {
            Log.w(TAG, "Search failed ($source: $query)", e)
            jsonError(Response.Status.INTERNAL_ERROR, "No se pudo buscar en $source: ${e.message}")
        }
    }

    private fun handleRelated(session: IHTTPSession): Response {
        val params = session.parameters
        val source = params["source"]?.firstOrNull()?.lowercase().orEmpty()
        val id = params["id"]?.firstOrNull().orEmpty().trim()
        val limit = params["limit"]?.firstOrNull()?.toIntOrNull() ?: 20

        if ((source != "youtube" && source != "soundcloud") || id.isEmpty()) {
            return jsonError(Response.Status.BAD_REQUEST, "Parámetros de pista no válidos.")
        }

        return try {
            val (cached, items) = SonoraExtractor.related(source, id, limit)
            val json = JSONObject().apply {
                put("source", source)
                put("id", id)
                put("cached", cached)
                put("results", SonoraExtractor.tracksToJsonArray(items))
            }
            jsonOk(json)
        } catch (e: Exception) {
            Log.w(TAG, "Related failed ($source:$id)", e)
            jsonOk(JSONObject().apply {
                put("source", source)
                put("id", id)
                put("cached", false)
                put("results", JSONArray())
            })
        }
    }

    private fun handleAudioInfo(session: IHTTPSession): Response {
        val params = session.parameters
        val source = params["source"]?.firstOrNull()?.lowercase().orEmpty()
        val id = params["id"]?.firstOrNull().orEmpty().trim()
        val prefer = params["prefer"]?.firstOrNull()?.lowercase()?.let { if (it == "aac") "aac" else "opus" } ?: "opus"
        if ((source != "youtube" && source != "soundcloud") || id.isEmpty()) {
            return jsonError(Response.Status.BAD_REQUEST, "Parámetros de pista no válidos.")
        }

        return try {
            val result = SonoraExtractor.resolveAudioStreamsWithMeta(source, id, prefer = prefer)
            val resolved = result.streams.first()
            val codecName = resolved.codec.ifEmpty {
                when (resolved.ext.lowercase()) {
                    "webm", "opus" -> "OPUS"
                    "m4a", "mp4", "aac" -> "AAC"
                    "mp3" -> "MP3"
                    else -> resolved.ext.uppercase()
                }
            }
            val audio = JSONObject().apply {
                put("ext", resolved.ext)
                put("abr", resolved.bitrate)
                put("asr", resolved.sampleRate)
                put("mime", resolved.mimeType)
                put("codec", codecName)
                if (resolved.loudnessDb != null) {
                    put("loudnessDb", resolved.loudnessDb)
                }
            }
            jsonOk(JSONObject().apply {
                put("ok", true)
                put("cached", result.cacheState == "hit")
                put("cacheState", result.cacheState)
                put("resolveMs", result.resolveMs)
                put("verificationRetry", false)
                put("audio", audio)
            })
        } catch (e: Exception) {
            Log.w(TAG, "AudioInfo/Prefetch failed ($source:$id)", e)
            val msg = e.message.orEmpty()
            val botBlock = msg.contains("LOGIN_REQUIRED", ignoreCase = true) ||
                msg.contains("not a bot", ignoreCase = true) ||
                msg.contains("Sign in to confirm", ignoreCase = true)
            jsonOk(JSONObject().apply {
                put("ok", false)
                if (botBlock) put("botBlock", true)
            })
        }
    }

    private fun safeDownloadFilename(title: String, artist: String, mime: String): String {
        val badChars = Regex("[<>:\"/\\\\|?*\\x00-\\x1f]+")
        val cleanArtist = badChars.replace(artist.replace(Regex("\\s*-\\s*Topic$", RegexOption.IGNORE_CASE), ""), " ").trim(' ', '.')
        val cleanTitle = badChars.replace(title, " ").trim(' ', '.')
        val baseRaw = if (cleanArtist.isNotEmpty() && cleanTitle.isNotEmpty() && !cleanTitle.contains(cleanArtist, ignoreCase = true)) {
            "$cleanArtist - $cleanTitle"
        } else {
            cleanTitle.ifEmpty { cleanArtist.ifEmpty { "cancion" } }
        }
        val base = baseRaw.replace(Regex("\\s+"), " ").trim().take(120).ifEmpty { "cancion" }
        val mimeClean = mime.substringBefore(";").trim().lowercase()
        val ext = when (mimeClean) {
            "audio/webm" -> "webm"
            "audio/mp4", "audio/m4a", "audio/x-m4a" -> "m4a"
            "audio/mpeg", "audio/mp3" -> "mp3"
            "audio/flac" -> "flac"
            "audio/ogg" -> "ogg"
            "audio/opus" -> "opus"
            "audio/wav", "audio/x-wav" -> "wav"
            "audio/aac" -> "aac"
            else -> "m4a"
        }
        return "$base.$ext"
    }

    private fun copyExactBytes(input: InputStream, out: java.io.OutputStream, totalBytes: Long): Long {
        val buf = ByteArray(16 * 1024)
        var remaining = totalBytes
        var written = 0L
        while (remaining > 0L) {
            val toRead = minOf(buf.size.toLong(), remaining).toInt()
            val n = input.read(buf, 0, toRead)
            if (n <= 0) break
            out.write(buf, 0, n)
            written += n
            remaining -= n
        }
        out.flush()
        return written
    }

    private fun handleOfflineSaveFile(session: IHTTPSession): Response {
        val ctx = appContext ?: return jsonError(Response.Status.INTERNAL_ERROR, "Contexto Android no disponible.")
        val contentLength = session.headers["content-length"]?.toLongOrNull() ?: -1L
        if (contentLength < 1024L) {
            return jsonError(Response.Status.BAD_REQUEST, "Archivo de audio vacío o incompleto.")
        }
        if (contentLength > 150L * 1024L * 1024L) {
            return jsonError(Response.Status.BAD_REQUEST, "Archivo demasiado grande.")
        }
        val title = session.parameters["title"]?.firstOrNull().orEmpty()
        val artist = session.parameters["artist"]?.firstOrNull().orEmpty()
        val mimeParam = session.parameters["mime"]?.firstOrNull().orEmpty()
        val mime = mimeParam.ifEmpty { session.headers["content-type"].orEmpty() }
            .substringBefore(";")
            .trim()
            .ifEmpty { "audio/mp4" }
        val filename = safeDownloadFilename(title, artist, mime)

        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val resolver = ctx.contentResolver
                val relPath = "${Environment.DIRECTORY_MUSIC}/Sonora/"
                val collection = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
                // Elimina copia anterior con el mismo nombre en Music/Sonora para evitar duplicados.
                try {
                    resolver.delete(
                        collection,
                        "${MediaStore.Audio.Media.DISPLAY_NAME}=? AND ${MediaStore.Audio.Media.RELATIVE_PATH}=?",
                        arrayOf(filename, relPath)
                    )
                } catch (_: Exception) {
                    // Ignorar si no existía
                }
                val values = ContentValues().apply {
                    put(MediaStore.Audio.Media.DISPLAY_NAME, filename)
                    put(MediaStore.Audio.Media.MIME_TYPE, mime)
                    put(MediaStore.Audio.Media.RELATIVE_PATH, relPath)
                    put(MediaStore.Audio.Media.IS_PENDING, 1)
                }
                val itemUri = resolver.insert(collection, values)
                    ?: return jsonError(Response.Status.INTERNAL_ERROR, "No se pudo crear el archivo en Música/Sonora.")
                var written = 0L
                try {
                    resolver.openOutputStream(itemUri)?.use { out ->
                        written = copyExactBytes(session.inputStream, out, contentLength)
                    } ?: throw IOException("No se pudo abrir el flujo de escritura.")
                    if (written < 1024L) {
                        resolver.delete(itemUri, null, null)
                        return jsonError(Response.Status.BAD_REQUEST, "Archivo incompleto.")
                    }
                    val done = ContentValues().apply { put(MediaStore.Audio.Media.IS_PENDING, 0) }
                    resolver.update(itemUri, done, null, null)
                } catch (e: Exception) {
                    try {
                        resolver.delete(itemUri, null, null)
                    } catch (_: Exception) {
                    }
                    throw e
                }
                jsonOk(JSONObject().apply {
                    put("ok", true)
                    put("filename", filename)
                    put("dir", relPath)
                    put("bytes", written)
                })
            } else {
                val baseDir = File(ctx.getExternalFilesDir(Environment.DIRECTORY_MUSIC) ?: ctx.filesDir, "Sonora")
                if (!baseDir.exists()) baseDir.mkdirs()
                val target = File(baseDir, filename)
                val tmp = File(baseDir, "$filename.tmp")
                val written = FileOutputStream(tmp).use { out ->
                    copyExactBytes(session.inputStream, out, contentLength)
                }
                if (written < 1024L) {
                    tmp.delete()
                    return jsonError(Response.Status.BAD_REQUEST, "Archivo incompleto.")
                }
                if (target.exists()) target.delete()
                tmp.renameTo(target)
                jsonOk(JSONObject().apply {
                    put("ok", true)
                    put("filename", filename)
                    put("dir", baseDir.absolutePath)
                    put("bytes", written)
                })
            }
        } catch (e: Exception) {
            Log.w(TAG, "No se pudo guardar archivo offline en Música/Sonora", e)
            jsonError(Response.Status.INTERNAL_ERROR, "No se pudo guardar en Música/Sonora: ${e.message}")
        }
    }

    private fun handleBackupCreate(session: IHTTPSession): Response {
        val files = HashMap<String, String>()
        try {
            session.parseBody(files)
        } catch (e: Exception) {
            return jsonError(Response.Status.BAD_REQUEST, "No se pudo leer el respaldo.")
        }
        val raw = files["postData"].orEmpty()
        if (raw.isEmpty() || raw.length > 2 * 1024 * 1024) {
            return jsonError(Response.Status.BAD_REQUEST, "El respaldo está vacío o supera el límite de 2 MB.")
        }
        val payload = try {
            JSONObject(raw)
        } catch (_: Exception) {
            return jsonError(Response.Status.BAD_REQUEST, "El respaldo no es un JSON válido.")
        }
        val now = System.currentTimeMillis()
        backupStore.entries.removeIf { now - it.value.first >= BACKUP_TTL_MS }
        val token = generateBackupToken()
        backupStore[token] = now to payload.toString()

        val lan = detectLanIp()
        val base = if (lan.isNotEmpty()) "http://$lan:$PORT" else "http://localhost:$PORT"
        val shareUrl = "$base/?import=$token"
        val json = JSONObject().apply {
            put("ok", true)
            put("token", token)
            put("url", shareUrl)
            put("expiresIn", (BACKUP_TTL_MS / 1000L).toInt())
            put("qrSvg", "")
        }
        return jsonOk(json)
    }

    private fun handleBackupGet(rawToken: String): Response {
        val token = rawToken.trim()
        if (!BACKUP_TOKEN_RE.matches(token)) {
            return jsonError(Response.Status.BAD_REQUEST, "Código de respaldo no válido.")
        }
        val entry = backupStore[token]
        val now = System.currentTimeMillis()
        if (entry == null || now - entry.first >= BACKUP_TTL_MS) {
            backupStore.remove(token)
            return jsonError(Response.Status.NOT_FOUND, "El respaldo expiró o no existe.")
        }
        val json = JSONObject().apply {
            put("ok", true)
            put("backup", JSONObject(entry.second))
        }
        return jsonOk(json)
    }

    private val translateAllowedLangs = setOf("es", "en", "pt", "fr", "it", "de", "ja", "ko", "zh-CN", "ru")
    private val translatableLineRegex = Regex("[\\p{L}\\p{N}]")

    private fun langBase(code: String): String =
        code.trim().lowercase().substringBefore("-")

    private fun googleTranslateText(text: String, target: String): Pair<String, String> {
        val encTarget = java.net.URLEncoder.encode(target, "UTF-8")
        // 1) Endpoint rápido dict-chrome-ex
        try {
            val fastBody = FormBody.Builder().add("q", text).build()
            val fastReq = Request.Builder()
                .url("https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=$encTarget")
                .post(fastBody)
                .header("User-Agent", "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36")
                .header("Accept", "application/json, text/plain, */*")
                .build()
            SonoraExtractor.downloader.client.newCall(fastReq).execute().use { resp ->
                if (resp.isSuccessful) {
                    val arr = JSONArray(resp.body?.string().orEmpty())
                    if (arr.length() > 0) {
                        val firstArr = arr.optJSONArray(0)
                        if (firstArr != null && firstArr.length() > 0) {
                            val translated = firstArr.optString(0, "")
                            val detected = if (firstArr.length() > 1 && !firstArr.isNull(1)) firstArr.optString(1, "").trim() else ""
                            if (translated.isNotEmpty()) return Pair(translated, detected)
                        } else {
                            val s = arr.optString(0, "")
                            if (s.isNotEmpty()) return Pair(s, "")
                        }
                    }
                }
            }
        } catch (_: Exception) {
            // fallback to gtx below
        }

        // 2) Respaldo translate_a/single (gtx)
        val body = FormBody.Builder()
            .add("q", text)
            .build()
        val url = "https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=$encTarget&dt=t"
        val req = Request.Builder()
            .url(url)
            .post(body)
            .header("User-Agent", "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36")
            .header("Accept", "application/json, text/plain, */*")
            .build()
        SonoraExtractor.downloader.client.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw IllegalStateException("Google Translate HTTP ${resp.code}")
            }
            val raw = resp.body?.string().orEmpty()
            val arr = JSONArray(raw)
            val segs = arr.optJSONArray(0) ?: throw IllegalStateException("Respuesta inesperada")
            val sb = StringBuilder()
            for (i in 0 until segs.length()) {
                val seg = segs.optJSONArray(i) ?: continue
                if (!seg.isNull(0)) sb.append(seg.optString(0, ""))
            }
            val detected = if (arr.length() > 2 && !arr.isNull(2)) arr.optString(2, "").trim() else ""
            return Pair(sb.toString(), detected)
        }
    }

    private fun myMemoryTranslateLine(text: String, target: String): String {
        val q = java.net.URLEncoder.encode(text.take(450), "UTF-8")
        val pair = java.net.URLEncoder.encode("autodetect|$target", "UTF-8")
        val req = Request.Builder()
            .url("https://api.mymemory.translated.net/get?q=$q&langpair=$pair")
            .get()
            .build()
        SonoraExtractor.downloader.client.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) throw IllegalStateException("MyMemory HTTP ${resp.code}")
            val obj = JSONObject(resp.body?.string().orEmpty())
            val out = obj.optJSONObject("responseData")?.optString("translatedText", "").orEmpty().trim()
            if (out.isEmpty() || out.uppercase().startsWith("MYMEMORY WARNING")) {
                throw IllegalStateException("MyMemory sin traducción")
            }
            return out
        }
    }

    private fun translateChunkAligned(
        chunk: List<String>,
        target: String,
        detectedCounts: MutableMap<String, Int>,
    ): Pair<List<String>, String> {
        val joined = chunk.joinToString("\n")
        return try {
            val (translated, detected) = googleTranslateText(joined, target)
            if (detected.isNotEmpty()) {
                detectedCounts[detected] = (detectedCounts[detected] ?: 0) + chunk.size
            }
            val parts = translated.replace("\r\n", "\n").split("\n").map { it.trim() }
            if (parts.size == chunk.size) {
                Pair(parts, "google")
            } else if (chunk.size == 1) {
                Pair(listOf(parts.filter { it.isNotEmpty() }.joinToString(" ").trim()), "google")
            } else {
                val mid = chunk.size / 2
                val (left, provL) = translateChunkAligned(chunk.subList(0, mid), target, detectedCounts)
                val (right, provR) = translateChunkAligned(chunk.subList(mid, chunk.size), target, detectedCounts)
                Pair(left + right, provL.ifEmpty { provR })
            }
        } catch (_: Exception) {
            val fallback = chunk.map { myMemoryTranslateLine(it, target) }
            Pair(fallback, "mymemory")
        }
    }

    private fun handleTranslateLyrics(session: IHTTPSession): Response {
        val files = HashMap<String, String>()
        try {
            session.parseBody(files)
        } catch (_: Exception) {
            return jsonError(Response.Status.BAD_REQUEST, "Solicitud de traducción no válida.")
        }
        val raw = files["postData"].orEmpty()
        val payload = try {
            JSONObject(raw)
        } catch (_: Exception) {
            return jsonError(Response.Status.BAD_REQUEST, "Formato de traducción no válido.")
        }
        val target = payload.optString("target", "es").trim()
        if (target !in translateAllowedLangs) {
            return jsonError(Response.Status.BAD_REQUEST, "Idioma de destino no soportado.")
        }
        val rawLines = payload.optJSONArray("lines")
            ?: return jsonError(Response.Status.BAD_REQUEST, "No hay líneas de letra para traducir.")
        val count = minOf(rawLines.length(), 400)
        if (count == 0) {
            return jsonError(Response.Status.BAD_REQUEST, "No hay líneas de letra para traducir.")
        }
        val lines = ArrayList<String>(count)
        for (i in 0 until count) {
            lines.add(rawLines.optString(i, "").replace('\r', ' ').replace('\n', ' ').trim().take(500))
        }
        val workIndices = lines.indices.filter { lines[it].isNotEmpty() && translatableLineRegex.containsMatchIn(lines[it]) }
        val translations = MutableList(lines.size) { "" }
        if (workIndices.isEmpty()) {
            return jsonOk(
                JSONObject().apply {
                    put("ok", true)
                    put("target", target)
                    put("detectedLang", "")
                    put("sameLanguage", false)
                    put("provider", "none")
                    put("translations", JSONArray(translations))
                }
            )
        }

        val chunks = ArrayList<List<Int>>()
        var current = ArrayList<Int>()
        var currentLen = 0
        for (idx in workIndices) {
            val len = lines[idx].length + 1
            if (current.isNotEmpty() && (currentLen + len > 1100 || current.size >= 28)) {
                chunks.add(current)
                current = ArrayList()
                currentLen = 0
            }
            current.add(idx)
            currentLen += len
        }
        if (current.isNotEmpty()) chunks.add(current)

        val detectedCounts = HashMap<String, Int>()
        var provider = "google"
        try {
            for (chunkIndices in chunks) {
                val chunkTexts = chunkIndices.map { lines[it] }
                val (chunkOut, prov) = translateChunkAligned(chunkTexts, target, detectedCounts)
                provider = prov
                for (i in chunkIndices.indices) {
                    translations[chunkIndices[i]] = chunkOut.getOrElse(i) { "" }
                }
            }
        } catch (e: Exception) {
            Log.w(TAG, "Lyrics translation failed", e)
            return jsonError(
                Response.Status.INTERNAL_ERROR,
                "No se pudo traducir la letra en este momento. Comprueba tu conexión a internet.",
            )
        }

        val detectedLang = detectedCounts.maxByOrNull { it.value }?.key.orEmpty()
        val sameLanguage = detectedLang.isNotEmpty() && langBase(detectedLang) == langBase(target)
        return jsonOk(
            JSONObject().apply {
                put("ok", true)
                put("target", target)
                put("detectedLang", detectedLang)
                put("sameLanguage", sameLanguage)
                put("provider", provider)
                put("translations", JSONArray(translations))
            }
        )
    }

    private fun handleTransferRelayUpload(session: IHTTPSession, rawTopic: String): Response {
        val topic = rawTopic.trim()
        if (!TRANSFER_TOPIC_RE.matches(topic)) {
            return jsonError(Response.Status.BAD_REQUEST, "Identificador de transferencia no válido.")
        }
        val files = HashMap<String, String>()
        try {
            session.parseBody(files)
        } catch (_: Exception) {
            return jsonError(Response.Status.BAD_REQUEST, "No se pudo leer el respaldo cifrado.")
        }
        val raw = files["postData"].orEmpty()
        if (raw.isEmpty() || raw.toByteArray(Charsets.UTF_8).size > TRANSFER_MAX_BYTES) {
            return jsonError(Response.Status.BAD_REQUEST, "El respaldo cifrado está vacío o supera el límite de 4 MB.")
        }
        val reqBody = raw.toRequestBody("text/plain; charset=utf-8".toMediaType())
        val req = Request.Builder()
            .url("$TRANSFER_RELAY_BASE/$topic")
            .put(reqBody)
            .header("Filename", "sonora-backup.enc")
            .build()
        return try {
            SonoraExtractor.downloader.client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    jsonError(Response.Status.INTERNAL_ERROR, "El servidor de transferencia respondió ${resp.code}.")
                } else {
                    jsonOk(JSONObject().put("ok", true))
                }
            }
        } catch (e: Exception) {
            Log.w(TAG, "Transfer relay upload failed", e)
            jsonError(Response.Status.INTERNAL_ERROR, "No se pudo subir el respaldo cifrado. Comprueba tu conexión a internet.")
        }
    }

    private fun handleTransferRelayDownload(rawTopic: String): Response {
        val topic = rawTopic.trim()
        if (!TRANSFER_TOPIC_RE.matches(topic)) {
            return jsonError(Response.Status.BAD_REQUEST, "Identificador de transferencia no válido.")
        }
        var attachmentUrl = ""
        var inlineMessage = ""
        for (attempt in 0..1) {
            val pollReq = Request.Builder()
                .url("$TRANSFER_RELAY_BASE/$topic/json?poll=1&since=1h")
                .get()
                .build()
            val bodyText = try {
                SonoraExtractor.downloader.client.newCall(pollReq).execute().use { resp ->
                    if (!resp.isSuccessful) {
                        return jsonError(Response.Status.NOT_FOUND, "No se encontró ningún respaldo con ese código.")
                    }
                    resp.body?.string().orEmpty()
                }
            } catch (e: Exception) {
                Log.w(TAG, "Transfer relay poll failed", e)
                return jsonError(Response.Status.INTERNAL_ERROR, "No se pudo conectar para descargar el respaldo.")
            }
            val lines = bodyText.lineSequence().map { it.trim() }.filter { it.isNotEmpty() }.toList()
            for (i in lines.lastIndex downTo 0) {
                try {
                    val msg = JSONObject(lines[i])
                    val attUrl = msg.optJSONObject("attachment")?.optString("url").orEmpty()
                    if (attUrl.startsWith("$TRANSFER_RELAY_BASE/file/")) {
                        attachmentUrl = attUrl
                        break
                    }
                    val m = msg.optString("message")
                    if (m.startsWith("{\"v\":2")) {
                        inlineMessage = m
                        break
                    }
                } catch (_: Exception) {
                    // ignora líneas no JSON
                }
            }
            if (attachmentUrl.isNotEmpty() || inlineMessage.isNotEmpty()) break
            if (attempt == 0) {
                try {
                    Thread.sleep(800L)
                } catch (_: InterruptedException) {
                    break
                }
            }
        }
        if (attachmentUrl.isEmpty() && inlineMessage.isEmpty()) {
            return jsonError(Response.Status.NOT_FOUND, "Código no encontrado o expirado. Verifica las 6 letras o genera un código nuevo.")
        }
        val envelope = if (attachmentUrl.isNotEmpty()) {
            val dlReq = Request.Builder().url(attachmentUrl).get().build()
            try {
                SonoraExtractor.downloader.client.newCall(dlReq).execute().use { resp ->
                    if (!resp.isSuccessful) {
                        return jsonError(Response.Status.NOT_FOUND, "El respaldo expiró o ya no está disponible.")
                    }
                    resp.body?.string().orEmpty()
                }
            } catch (e: Exception) {
                Log.w(TAG, "Transfer relay attachment download failed", e)
                return jsonError(Response.Status.INTERNAL_ERROR, "Se interrumpió la descarga del respaldo.")
            }
        } else {
            inlineMessage
        }
        return withCors(newFixedLengthResponse(Response.Status.OK, "text/plain; charset=utf-8", envelope))
    }

    private fun generateBackupToken(): String {
        val alphabet = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
        val rnd = SecureRandom()
        return (1..8).map { alphabet[rnd.nextInt(alphabet.length)] }.joinToString("")
    }

    private fun detectLanIp(): String {
        return try {
            val ifaces = NetworkInterface.getNetworkInterfaces() ?: return ""
            while (ifaces.hasMoreElements()) {
                val iface = ifaces.nextElement()
                if (!iface.isUp || iface.isLoopback) continue
                val addrs = iface.inetAddresses
                while (addrs.hasMoreElements()) {
                    val addr = addrs.nextElement()
                    if (addr is Inet4Address && !addr.isLoopbackAddress) {
                        val ip = addr.hostAddress.orEmpty()
                        if (ip.isNotEmpty()) return ip
                    }
                }
            }
            ""
        } catch (_: Exception) {
            ""
        }
    }

    private fun cookiesStatusJson(): JSONObject {
        val active = SonoraExtractor.downloader.hasCookies()
        val count = SonoraExtractor.downloader.getCookieCount()
        return JSONObject().apply {
            put("active", active)
            put("mode", if (active) "file" else "none")
            put("browser", "")
            put("cookie_count", count)
            put("file_exists", active)
        }
    }

    private fun handleCookiesStatus(): Response = jsonOk(cookiesStatusJson())

    private fun handleCookiesUpload(session: IHTTPSession): Response {
        val files = HashMap<String, String>()
        try {
            session.parseBody(files)
        } catch (_: Exception) {
            return jsonError(Response.Status.BAD_REQUEST, "No se pudo leer el archivo cookies.txt.")
        }
        val raw = files["postData"].orEmpty()
        if (raw.isEmpty() || raw.length > 2 * 1024 * 1024) {
            return jsonError(Response.Status.BAD_REQUEST, "El archivo cookies.txt está vacío o es demasiado grande.")
        }
        val content = try {
            JSONObject(raw).optString("content", "")
        } catch (_: Exception) {
            ""
        }
        if (content.isBlank()) {
            return jsonError(Response.Status.BAD_REQUEST, "El contenido de cookies.txt está vacío.")
        }
        return try {
            SonoraExtractor.downloader.saveCookiesTxt(content)
            SonoraExtractor.clearStreamCache()
            jsonOk(cookiesStatusJson())
        } catch (e: Exception) {
            jsonError(Response.Status.BAD_REQUEST, e.message ?: "No se pudieron guardar las cookies.")
        }
    }

    private fun handleCookiesClear(): Response {
        SonoraExtractor.downloader.clearCookies()
        SonoraExtractor.clearStreamCache()
        return jsonOk(cookiesStatusJson())
    }

    // --------------------------------------------------------------------- //
    // Zona Video — /api/video/*
    // --------------------------------------------------------------------- //

    private fun handleVideoDiscover(session: IHTTPSession): Response {
        val params = session.parameters
        val category = params["category"]?.firstOrNull()?.lowercase()?.ifBlank { "all" } ?: "all"
        val limit = (params["limit"]?.firstOrNull()?.toIntOrNull() ?: 12).coerceIn(4, 30)
        val page = (params["page"]?.firstOrNull()?.toIntOrNull() ?: 1).coerceIn(1, 5)
        return try {
            val (cached, pool) = SonoraExtractor.discoverVideos(category)
            val start = ((page - 1) * limit).coerceAtMost(pool.size)
            val end = (start + limit).coerceAtMost(pool.size)
            val slice = pool.subList(start, end)
            val catsArr = JSONArray()
            for ((k, v) in SonoraExtractor.videoCategories) {
                catsArr.put(JSONObject().put("id", k).put("label", v.first))
            }
            jsonOk(JSONObject().apply {
                put("ok", true)
                put("category", if (SonoraExtractor.videoCategories.containsKey(category)) category else "all")
                put("categories", catsArr)
                put("items", SonoraExtractor.videosToJsonArray(slice))
                put("page", page)
                put("hasMore", end < pool.size)
                put("total", pool.size)
                put("cached", cached)
            })
        } catch (e: Exception) {
            Log.w(TAG, "Video discover failed ($category)", e)
            jsonError(Response.Status.INTERNAL_ERROR, "No se pudieron cargar videos: ${e.message}")
        }
    }

    private fun handleVideoSearch(session: IHTTPSession): Response {
        val params = session.parameters
        val q = params["q"]?.firstOrNull().orEmpty().trim()
        val duration = params["duration"]?.firstOrNull()?.lowercase()?.ifBlank { "all" } ?: "all"
        val limit = (params["limit"]?.firstOrNull()?.toIntOrNull() ?: 15).coerceIn(4, 30)
        val page = (params["page"]?.firstOrNull()?.toIntOrNull() ?: 1).coerceIn(1, 5)
        if (q.isEmpty()) {
            return jsonOk(JSONObject().apply {
                put("ok", true)
                put("query", "")
                put("duration", duration)
                put("items", JSONArray())
                put("page", page)
                put("hasMore", false)
                put("cached", false)
            })
        }
        return try {
            val (cached, pool) = SonoraExtractor.searchVideos(q, duration)
            val start = ((page - 1) * limit).coerceAtMost(pool.size)
            val end = (start + limit).coerceAtMost(pool.size)
            val slice = pool.subList(start, end)
            jsonOk(JSONObject().apply {
                put("ok", true)
                put("query", q)
                put("duration", duration)
                put("items", SonoraExtractor.videosToJsonArray(slice))
                put("page", page)
                put("hasMore", end < pool.size)
                put("total", pool.size)
                put("cached", cached)
            })
        } catch (e: Exception) {
            Log.w(TAG, "Video search failed ($q)", e)
            jsonError(Response.Status.INTERNAL_ERROR, "Error al buscar videos: ${e.message}")
        }
    }

    private fun handleVideoRelated(session: IHTTPSession): Response {
        val params = session.parameters
        val id = params["id"]?.firstOrNull().orEmpty().trim()
        val limit = (params["limit"]?.firstOrNull()?.toIntOrNull() ?: 12).coerceIn(4, 25)
        if (id.length < 6) {
            return jsonError(Response.Status.BAD_REQUEST, "ID de video no válido.")
        }
        return try {
            val (cached, items) = SonoraExtractor.relatedVideos(id, limit)
            jsonOk(JSONObject().apply {
                put("ok", true)
                put("id", id)
                put("items", SonoraExtractor.videosToJsonArray(items))
                put("cached", cached)
            })
        } catch (e: Exception) {
            Log.w(TAG, "Video related failed ($id)", e)
            jsonOk(JSONObject().apply {
                put("ok", true)
                put("id", id)
                put("items", JSONArray())
                put("cached", false)
            })
        }
    }

    private fun handleVideoChannel(session: IHTTPSession): Response {
        val params = session.parameters
        val rawCid = params["channelId"]?.firstOrNull().orEmpty().trim()
        val cname = params["channel"]?.firstOrNull().orEmpty().trim().take(120)
        val sort = params["sort"]?.firstOrNull()?.lowercase()?.ifBlank { "recent" } ?: "recent"
        val limit = (params["limit"]?.firstOrNull()?.toIntOrNull() ?: 18).coerceIn(6, 30)
        return try {
            jsonOk(SonoraExtractor.fetchChannelProfile(rawCid, cname, sort, limit))
        } catch (e: Exception) {
            Log.w(TAG, "Video channel failed ($rawCid / $cname)", e)
            jsonError(Response.Status.INTERNAL_ERROR, "No se pudo cargar el canal: ${e.message}")
        }
    }

    private fun handleVideoChannelFeed(session: IHTTPSession): Response {
        val params = session.parameters
        val rawCid = params["channelId"]?.firstOrNull().orEmpty().trim()
        val cname = params["channel"]?.firstOrNull().orEmpty().trim().take(120)
        val limit = (params["limit"]?.firstOrNull()?.toIntOrNull() ?: 12).coerceIn(1, 15)
        return try {
            val (cached, cid, resolvedName, items) = SonoraExtractor.fetchChannelFeed(rawCid, cname, limit)
            jsonOk(JSONObject().apply {
                put("ok", true)
                put("channelId", cid)
                put("channel", resolvedName)
                put("items", items)
                put("cached", cached)
            })
        } catch (e: Exception) {
            Log.w(TAG, "Video channel-feed failed ($rawCid / $cname)", e)
            jsonOk(JSONObject().apply {
                put("ok", true)
                put("channelId", rawCid)
                put("channel", cname)
                put("items", JSONArray())
                put("cached", false)
            })
        }
    }

    private fun handleVideoComments(session: IHTTPSession): Response {
        val params = session.parameters
        val id = params["id"]?.firstOrNull().orEmpty().trim()
        val limit = (params["limit"]?.firstOrNull()?.toIntOrNull() ?: 15).coerceIn(5, 40)
        val page = (params["page"]?.firstOrNull()?.toIntOrNull() ?: 1).coerceIn(1, 5)
        if (id.length < 6) {
            return jsonError(Response.Status.BAD_REQUEST, "ID de video no válido.")
        }
        return try {
            val (cached, pool) = SonoraExtractor.videoComments(id)
            val start = ((page - 1) * limit).coerceAtMost(pool.size)
            val end = (start + limit).coerceAtMost(pool.size)
            val arr = JSONArray()
            for (c in pool.subList(start, end)) arr.put(c)
            jsonOk(JSONObject().apply {
                put("ok", true)
                put("id", id)
                put("items", arr)
                put("total", pool.size)
                put("page", page)
                put("hasMore", end < pool.size)
                put("cached", cached)
            })
        } catch (e: Exception) {
            Log.w(TAG, "Video comments failed ($id)", e)
            jsonOk(JSONObject().apply {
                put("ok", true)
                put("id", id)
                put("items", JSONArray())
                put("total", 0)
                put("page", page)
                put("hasMore", false)
                put("cached", false)
            })
        }
    }

    private fun handleVideoInfo(session: IHTTPSession): Response {
        val id = session.parameters["id"]?.firstOrNull().orEmpty().trim()
        if (id.length < 6) {
            return jsonError(Response.Status.BAD_REQUEST, "ID de video no válido.")
        }
        return try {
            val info = SonoraExtractor.resolveVideo(id)
            val qArr = JSONArray()
            for (s in info.streams) {
                qArr.put(JSONObject().apply {
                    put("quality", s.quality)
                    put("height", s.height)
                    put("ext", s.ext)
                    put("mime", s.mime)
                    put("videoOnly", s.videoOnly)
                })
            }
            jsonOk(JSONObject().apply {
                put("ok", true)
                put("id", info.id)
                put("title", info.title)
                put("channel", info.channel)
                put("channelId", info.channelId)
                put("duration", info.duration)
                put("views", info.views)
                put("description", info.description)
                put("thumbnail", info.thumbnail)
                put("uploaded", info.uploaded)
                put("qualities", qArr)
            })
        } catch (e: Exception) {
            Log.w(TAG, "Video info failed ($id)", e)
            jsonError(Response.Status.INTERNAL_ERROR, "No se pudo cargar el video: ${e.message}")
        }
    }

    private fun handleVideoStream(session: IHTTPSession): Response {
        val params = session.parameters
        val id = params["id"]?.firstOrNull().orEmpty().trim()
        val quality = params["quality"]?.firstOrNull()?.lowercase()?.ifBlank { "auto" } ?: "auto"
        if (id.length < 6) {
            return jsonError(Response.Status.BAD_REQUEST, "ID de video no válido.")
        }
        val rangeHeader = session.headers["range"]
        val isHead = session.method == Method.HEAD
        return proxyVideoStream(id, quality, rangeHeader, isHead, retried = false)
    }

    private fun proxyVideoStream(
        id: String,
        quality: String,
        rangeHeader: String?,
        isHead: Boolean,
        retried: Boolean
    ): Response {
        val resolved = try {
            SonoraExtractor.resolveVideo(id, forceRefresh = retried)
        } catch (e: Exception) {
            return jsonError(Response.Status.INTERNAL_ERROR, "No se pudo reproducir el video: ${e.message}")
        }
        val picked = SonoraExtractor.pickVideoStream(resolved, quality)
        val cookieHdr = SonoraExtractor.downloader.getCookieHeaderForUrl(picked.url)

        if (isHead) {
            val headReq = Request.Builder()
                .url(picked.url)
                .header("User-Agent", NewPipeDownloader.USER_AGENT)
                .header("Accept-Encoding", "identity")
                .apply {
                    if (cookieHdr.isNotEmpty()) header("Cookie", cookieHdr)
                    if (!rangeHeader.isNullOrBlank()) header("Range", rangeHeader)
                }
                .head()
                .build()
            val upstream = try {
                SonoraExtractor.downloader.streamClient.newCall(headReq).execute()
            } catch (e: Exception) {
                return jsonError(Response.Status.INTERNAL_ERROR, "No se pudo conectar con el video: ${e.message}")
            }
            if (upstream.code in listOf(401, 403, 404, 410) && !retried) {
                upstream.close()
                SonoraExtractor.invalidateVideo(id)
                return proxyVideoStream(id, quality, rangeHeader, isHead = true, retried = true)
            }
            if (!upstream.isSuccessful && upstream.code != 206) {
                val code = upstream.code
                upstream.close()
                return jsonError(Response.Status.INTERNAL_ERROR, "La fuente de video respondió $code.")
            }
            val contentType = upstream.header("Content-Type") ?: picked.mime
            val contentLength = upstream.header("Content-Length")?.toLongOrNull() ?: -1L
            val contentRange = upstream.header("Content-Range")
            val status = if (upstream.code == 206) Response.Status.PARTIAL_CONTENT else Response.Status.OK
            upstream.close()
            val headResp = newFixedLengthResponse(status, contentType, "")
            headResp.addHeader("Accept-Ranges", "bytes")
            headResp.addHeader("Cache-Control", "no-store")
            headResp.addHeader("Connection", "close")
            headResp.addHeader("X-Sonora-Video-Quality", picked.quality)
            if (!contentRange.isNullOrBlank()) headResp.addHeader("Content-Range", contentRange)
            if (contentLength >= 0) headResp.addHeader("Content-Length", contentLength.toString())
            return withCors(headResp)
        }

        // Igual que en PC y en /api/stream: pedir bloques Range acotados (512 KB inicial para
        // primer cuadro ultrarrápido y luego tramos secuenciales de 4 MB) para evitar el
        // freno de velocidad (throttling) de googlevideo.com que causa buffering eterno.
        val parsedRange = parseClientRange(rangeHeader)
        val clientWantedRange = parsedRange != null
        val reqStart = parsedRange?.first ?: 0L
        val reqEnd = parsedRange?.second
        val firstChunkSize = if (reqStart == 0L) VIDEO_FIRST_CHUNK else VIDEO_RANGE_CHUNK
        val firstChunkEnd = if (reqEnd != null) {
            minOf(reqEnd, reqStart + firstChunkSize - 1)
        } else {
            reqStart + firstChunkSize - 1
        }

        val firstReq = Request.Builder()
            .url(picked.url)
            .header("User-Agent", NewPipeDownloader.USER_AGENT)
            .header("Accept-Encoding", "identity")
            .header("Range", "bytes=$reqStart-$firstChunkEnd")
            .apply { if (cookieHdr.isNotEmpty()) header("Cookie", cookieHdr) }
            .build()
        val upstream = try {
            SonoraExtractor.downloader.streamClient.newCall(firstReq).execute()
        } catch (e: Exception) {
            return jsonError(Response.Status.INTERNAL_ERROR, "No se pudo conectar con el video: ${e.message}")
        }

        if (upstream.code in listOf(401, 403, 404, 410) && !retried) {
            upstream.close()
            SonoraExtractor.invalidateVideo(id)
            return proxyVideoStream(id, quality, rangeHeader, isHead = false, retried = true)
        }
        if (!upstream.isSuccessful && upstream.code != 206) {
            val code = upstream.code
            upstream.close()
            return jsonError(Response.Status.INTERNAL_ERROR, "La fuente de video respondió $code.")
        }

        val contentType = upstream.header("Content-Type") ?: picked.mime
        val upstreamRange = upstream.header("Content-Range")
        val firstBodyLen = upstream.header("Content-Length")?.toLongOrNull() ?: -1L
        val totalSize = parseTotalFromContentRange(upstreamRange)
            ?: if (upstream.code == 200) firstBodyLen else -1L

        if (totalSize > 0 && reqStart >= totalSize) {
            upstream.close()
            val satResp = newFixedLengthResponse(Response.Status.RANGE_NOT_SATISFIABLE, MIME_PLAINTEXT, "")
            satResp.addHeader("Accept-Ranges", "bytes")
            satResp.addHeader("Content-Range", "bytes */$totalSize")
            satResp.addHeader("Connection", "close")
            return withCors(satResp)
        }

        val bodyStream = upstream.body?.byteStream() ?: run {
            upstream.close()
            return jsonError(Response.Status.INTERNAL_ERROR, "Flujo de video vacío.")
        }

        val finalEnd = when {
            reqEnd != null && totalSize > 0 -> minOf(reqEnd, totalSize - 1)
            totalSize > 0 -> totalSize - 1
            firstBodyLen > 0 -> reqStart + firstBodyLen - 1
            else -> firstChunkEnd
        }
        val responseLength = (finalEnd - reqStart + 1).coerceAtLeast(1L)
        val firstDeliveredEnd = if (firstBodyLen > 0) {
            reqStart + firstBodyLen - 1
        } else {
            minOf(firstChunkEnd, finalEnd)
        }
        val nextStart = firstDeliveredEnd + 1

        val inputStream: InputStream = SequentialRangeInputStream(
            source = "youtube",
            id = id,
            initialUrl = picked.url,
            initialUserAgent = NewPipeDownloader.USER_AGENT,
            initialResponse = upstream,
            initialStream = bodyStream,
            nextOffset = nextStart,
            endOffset = finalEnd,
            chunkSize = VIDEO_RANGE_CHUNK,
            videoQuality = picked.quality
        )

        val status = if (clientWantedRange) Response.Status.PARTIAL_CONTENT else Response.Status.OK
        val resp = newFixedLengthResponse(status, contentType, inputStream, responseLength)
        resp.addHeader("Accept-Ranges", "bytes")
        resp.addHeader("Cache-Control", "no-store")
        resp.addHeader("Connection", "close")
        resp.addHeader("X-Sonora-Video-Quality", picked.quality)
        if (clientWantedRange && totalSize > 0) {
            resp.addHeader("Content-Range", "bytes $reqStart-$finalEnd/$totalSize")
        }
        return withCors(resp)
    }

    private fun handleStream(session: IHTTPSession): Response {
        val params = session.parameters
        val source = params["source"]?.firstOrNull()?.lowercase().orEmpty()
        val id = params["id"]?.firstOrNull().orEmpty().trim()
        if ((source != "youtube" && source != "soundcloud") || id.isEmpty()) {
            return jsonError(Response.Status.BAD_REQUEST, "Parámetros de pista no válidos.")
        }

        val rangeHeader = session.headers["range"]
        val isHead = session.method == Method.HEAD
        val forceHls = params["forceHls"]?.firstOrNull() == "1"
        val prefer = params["prefer"]?.firstOrNull()?.lowercase()?.let { if (it == "aac") "aac" else "opus" } ?: "opus"
        return try {
            val result = SonoraExtractor.resolveAudioStreamsWithMeta(source, id, prefer = prefer)
            val streams = if (forceHls) {
                result.streams.filter { it.isHlsManifest }.ifEmpty { result.streams }
            } else {
                result.streams
            }
            val resp = proxyAudioCandidates(source, id, streams, rangeHeader, prefer = prefer, isHead = isHead, retried = false)
            resp.addHeader("X-Sonora-Cache", result.cacheState)
            resp.addHeader("X-Sonora-Resolve-Ms", result.resolveMs.toString())
            resp
        } catch (e: Exception) {
            Log.w(TAG, "Stream resolve failed ($source:$id)", e)
            jsonError(Response.Status.INTERNAL_ERROR, "No se pudo obtener el audio: ${e.message}")
        }
    }

    private fun proxyAudioCandidates(
        source: String,
        id: String,
        candidates: List<ResolvedStream>,
        rangeHeader: String?,
        prefer: String,
        isHead: Boolean,
        retried: Boolean
    ): Response {
        var lastCode = 502
        var sawAdaptiveError = false
        for (resolved in candidates) {
            if (resolved.isHlsManifest) {
                val hlsResp = proxyHlsAudioStream(source, id, resolved, isHead = isHead)
                if (hlsResp != null) {
                    if (sawAdaptiveError) {
                        lastStreamError = "recovered-hls [$source:$id] vis=${SonoraExtractor.lastVisitorSource}"
                    }
                    return hlsResp
                }
                continue
            }
            if (isHead) {
                val cookieHdr = SonoraExtractor.downloader.getCookieHeaderForUrl(resolved.url)
                val headReq = Request.Builder()
                    .url(resolved.url)
                    .header("User-Agent", resolved.userAgent)
                    .header("Accept-Encoding", "identity")
                    .apply {
                        if (cookieHdr.isNotEmpty()) header("Cookie", cookieHdr)
                        if (!rangeHeader.isNullOrBlank()) header("Range", rangeHeader)
                    }
                    .head()
                    .build()
                val upstream = try {
                    SonoraExtractor.downloader.streamClient.newCall(headReq).execute()
                } catch (e: Exception) {
                    Log.w(TAG, "HEAD error for $source:$id (${resolved.ext}): ${e.message}")
                    continue
                }
                if (upstream.code in listOf(401, 403, 404, 410) || (!upstream.isSuccessful && upstream.code != 206)) {
                    lastCode = upstream.code
                    upstream.close()
                    continue
                }
                val contentType = upstream.header("Content-Type") ?: resolved.mimeType
                val contentLength = upstream.header("Content-Length")?.toLongOrNull() ?: -1L
                val status = if (upstream.code == 206) Response.Status.PARTIAL_CONTENT else Response.Status.OK
                val contentRange = upstream.header("Content-Range")
                upstream.close()
                val headResp = newFixedLengthResponse(status, contentType, "")
                headResp.addHeader("Accept-Ranges", "bytes")
                headResp.addHeader("Cache-Control", "no-store")
                headResp.addHeader("Connection", "close")
                if (contentLength >= 0) headResp.addHeader("Content-Length", contentLength.toString())
                contentRange?.let { headResp.addHeader("Content-Range", it) }
                return withCors(headResp)
            }

            // Parseamos el Range del cliente (si lo hay). Pedimos a googlevideo.com en bloques
            // secuenciales de hasta 8 MB (como yt-dlp) con fin explícito para obtener velocidad
            // máxima (>10 MB/s) sin disparar los bloqueos HTTP 403 por peticiones paralelas.
            val parsedRange = parseClientRange(rangeHeader)
            val clientWantedRange = parsedRange != null
            val reqStart = parsedRange?.first ?: 0L
            val reqEnd = parsedRange?.second
            val firstChunkEnd = if (reqEnd != null) {
                minOf(reqEnd, reqStart + CHUNK_SIZE - 1)
            } else {
                reqStart + CHUNK_SIZE - 1
            }

            val cookieHdr = SonoraExtractor.downloader.getCookieHeaderForUrl(resolved.url)
            val firstReq = Request.Builder()
                .url(resolved.url)
                .header("User-Agent", resolved.userAgent)
                .header("Accept-Encoding", "identity")
                .header("Range", "bytes=$reqStart-$firstChunkEnd")
                .apply { if (cookieHdr.isNotEmpty()) header("Cookie", cookieHdr) }
                .build()

            val upstream = try {
                SonoraExtractor.downloader.streamClient.newCall(firstReq).execute()
            } catch (e: Exception) {
                Log.w(TAG, "Upstream error for $source:$id (${resolved.ext}): ${e.message}")
                continue
            }

            if (upstream.code in listOf(401, 403, 404, 410) || (!upstream.isSuccessful && upstream.code != 206)) {
                lastCode = upstream.code
                sawAdaptiveError = true
                lastStreamError = "first ${upstream.code} [$source:$id] vis=${SonoraExtractor.lastVisitorSource}"
                upstream.close()
                continue
            }

            val contentType = upstream.header("Content-Type") ?: resolved.mimeType
            val upstreamRange = upstream.header("Content-Range")
            val firstBodyLen = upstream.header("Content-Length")?.toLongOrNull() ?: -1L
            val totalSize = parseTotalFromContentRange(upstreamRange)
                ?: if (upstream.code == 200) firstBodyLen else -1L

            val bodyStream = upstream.body?.byteStream()
            if (bodyStream == null) {
                upstream.close()
                continue
            }

            val finalEnd = when {
                reqEnd != null && totalSize > 0 -> minOf(reqEnd, totalSize - 1)
                totalSize > 0 -> totalSize - 1
                firstBodyLen > 0 -> reqStart + firstBodyLen - 1
                else -> firstChunkEnd
            }
            val responseLength = (finalEnd - reqStart + 1).coerceAtLeast(1L)
            val firstDeliveredEnd = if (firstBodyLen > 0) {
                reqStart + firstBodyLen - 1
            } else {
                minOf(firstChunkEnd, finalEnd)
            }
            val nextStart = firstDeliveredEnd + 1

            val inputStream: InputStream = SequentialRangeInputStream(
                source = source,
                id = id,
                initialUrl = resolved.url,
                initialUserAgent = resolved.userAgent,
                initialResponse = upstream,
                initialStream = bodyStream,
                nextOffset = nextStart,
                endOffset = finalEnd
            )

            val status = if (clientWantedRange) Response.Status.PARTIAL_CONTENT else Response.Status.OK
            val resp = newFixedLengthResponse(status, contentType, inputStream, responseLength)
            resp.addHeader("Accept-Ranges", "bytes")
            resp.addHeader("Cache-Control", "no-store")
            resp.addHeader("Connection", "close")
            val codecName = resolved.codec.ifEmpty {
                when (resolved.ext.lowercase()) {
                    "webm", "opus" -> "OPUS"
                    "m4a", "mp4", "aac" -> "AAC"
                    "mp3" -> "MP3"
                    else -> resolved.ext.uppercase()
                }
            }
            resp.addHeader("X-Sonora-Codec", codecName)
            if (resolved.bitrate > 0) {
                resp.addHeader("X-Sonora-Bitrate", resolved.bitrate.toString())
            }
            if (resolved.sampleRate > 0) {
                resp.addHeader("X-Sonora-SampleRate", resolved.sampleRate.toString())
            }
            if (resolved.loudnessDb != null) {
                resp.addHeader("X-Sonora-Loudness", resolved.loudnessDb.toString())
            }
            if (clientWantedRange && totalSize > 0) {
                resp.addHeader("Content-Range", "bytes $reqStart-$finalEnd/$totalSize")
            }
            return withCors(resp)
        }

        if (!retried) {
            SonoraExtractor.invalidateStream(source, id)
            val fresh = SonoraExtractor.resolveAudioStreams(source, id, prefer = prefer, forceRefresh = true)
            return proxyAudioCandidates(source, id, fresh, rangeHeader, prefer = prefer, isHead = isHead, retried = true)
        }

        return jsonError(Response.Status.INTERNAL_ERROR, "La fuente de audio respondió $lastCode.")
    }

    private fun proxyHlsAudioStream(
        source: String,
        id: String,
        resolved: ResolvedStream,
        isHead: Boolean
    ): Response? {
        if (isHead) {
            val headResp = newFixedLengthResponse(Response.Status.OK, "audio/aac", "")
            headResp.addHeader("Accept-Ranges", "none")
            headResp.addHeader("Cache-Control", "no-store")
            headResp.addHeader("Connection", "close")
            headResp.addHeader("X-Sonora-Codec", "AAC")
            headResp.addHeader("X-Sonora-Bitrate", resolved.bitrate.toString())
            headResp.addHeader("X-Sonora-Mode", "hls-fallback")
            return withCors(headResp)
        }

        val masterBody = try {
            val req = Request.Builder()
                .url(resolved.url)
                .header("User-Agent", resolved.userAgent)
                .get()
                .build()
            SonoraExtractor.downloader.client.newCall(req).execute().use { resp ->
                if (!resp.isSuccessful) {
                    lastStreamError = "hls-master ${resp.code} [$source:$id]"
                    return null
                }
                resp.body?.string().orEmpty()
            }
        } catch (e: Exception) {
            lastStreamError = "hls-master ex (${e.message}) [$source:$id]"
            return null
        }

        // Extrae las pistas TYPE=AUDIO del manifiesto maestro; prioriza itag/234 (128 kbps AAC)
        val audioPlaylists = masterBody.lineSequence()
            .filter { it.contains("TYPE=AUDIO") && it.contains("URI=\"") }
            .mapNotNull { line -> HLS_URI_RE.find(line)?.groupValues?.getOrNull(1) }
            .toList()
        if (audioPlaylists.isEmpty()) {
            lastStreamError = "hls-no-audio [$source:$id]"
            return null
        }

        val orderedPlaylists = audioPlaylists.sortedByDescending { u ->
            when {
                u.contains("/itag/234/") -> 300
                u.contains("/itag/140/") -> 250
                u.contains("/itag/233/") -> 100
                else -> 150
            }
        }

        for (playlistUrl in orderedPlaylists) {
            val segments = try {
                val plReq = Request.Builder()
                    .url(playlistUrl)
                    .header("User-Agent", resolved.userAgent)
                    .get()
                    .build()
                SonoraExtractor.downloader.client.newCall(plReq).execute().use { resp ->
                    if (!resp.isSuccessful) {
                        emptyList()
                    } else {
                        resp.body?.string().orEmpty()
                            .lineSequence()
                            .map { it.trim() }
                            .filter { it.startsWith("http://") || it.startsWith("https://") }
                            .toList()
                    }
                }
            } catch (_: Exception) {
                continue
            }
            if (segments.isEmpty()) continue

            val firstBytes = fetchHlsAdtsSegment(segments.first(), resolved.userAgent) ?: continue
            val bitrate = if (playlistUrl.contains("/itag/233/")) 48 else 128
            val hlsStream = HlsAdtsAudioInputStream(
                segments = segments,
                firstSegment = firstBytes,
                userAgent = resolved.userAgent
            )
            val resp = newChunkedResponse(Response.Status.OK, "audio/aac", hlsStream)
            resp.addHeader("Accept-Ranges", "none")
            resp.addHeader("Cache-Control", "no-store")
            resp.addHeader("Connection", "close")
            resp.addHeader("X-Sonora-Codec", "AAC")
            resp.addHeader("X-Sonora-Bitrate", bitrate.toString())
            resp.addHeader("X-Sonora-Mode", "hls-fallback")
            return withCors(resp)
        }

        return null
    }

    private fun fetchHlsAdtsSegment(url: String, userAgent: String): ByteArray? {
        for (attempt in 0 until 2) {
            try {
                val req = Request.Builder()
                    .url(url)
                    .header("User-Agent", userAgent)
                    .header("Accept-Encoding", "identity")
                    .get()
                    .build()
                val result = SonoraExtractor.downloader.streamClient.newCall(req).execute().use { resp ->
                    if (!resp.isSuccessful) {
                        null
                    } else {
                        resp.body?.bytes()?.let { stripId3Header(it) }
                    }
                }
                if (result != null) return result
            } catch (_: Exception) {
            }
        }
        return null
    }

    private fun stripId3Header(data: ByteArray): ByteArray {
        if (data.size >= 10 && data[0] == 'I'.code.toByte() && data[1] == 'D'.code.toByte() && data[2] == '3'.code.toByte()) {
            val size =
                ((data[6].toInt() and 0x7F) shl 21) or
                ((data[7].toInt() and 0x7F) shl 14) or
                ((data[8].toInt() and 0x7F) shl 7) or
                (data[9].toInt() and 0x7F)
            val offset = 10 + size
            if (offset in 10 until data.size) {
                return data.copyOfRange(offset, data.size)
            }
        }
        return data
    }

    private inner class HlsAdtsAudioInputStream(
        private val segments: List<String>,
        firstSegment: ByteArray,
        private val userAgent: String
    ) : InputStream() {
        private var segIndex = 1
        private var current: ByteArray = firstSegment
        private var pos = 0
        @Volatile
        private var closed = false

        private fun advanceSegment(): Boolean {
            if (closed || segIndex >= segments.size) return false
            val next = fetchHlsAdtsSegment(segments[segIndex++], userAgent) ?: return false
            current = next
            pos = 0
            return true
        }

        override fun read(): Int {
            while (!closed) {
                if (pos < current.size) {
                    return current[pos++].toInt() and 0xFF
                }
                if (!advanceSegment()) return -1
            }
            return -1
        }

        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (len == 0) return 0
            while (!closed) {
                if (pos < current.size) {
                    val toCopy = minOf(len, current.size - pos)
                    System.arraycopy(current, pos, b, off, toCopy)
                    pos += toCopy
                    return toCopy
                }
                if (!advanceSegment()) return -1
            }
            return -1
        }

        override fun close() {
            closed = true
            super.close()
        }
    }

    private fun handleStatic(rawUri: String): Response {
        val clean = rawUri.substringBefore("?").trimStart('/').ifEmpty { "index.html" }
        if (clean.contains("..")) {
            return newFixedLengthResponse(Response.Status.FORBIDDEN, MIME_PLAINTEXT, "Forbidden")
        }
        val assetPath = "www/$clean"
        val am = assets ?: return newFixedLengthResponse(Response.Status.NOT_FOUND, MIME_PLAINTEXT, "No Assets")
        return try {
            val bytes = am.open(assetPath).use { it.readBytes() }
            val resp = newFixedLengthResponse(
                Response.Status.OK,
                guessMime(clean),
                ByteArrayInputStream(bytes),
                bytes.size.toLong()
            )
            resp.addHeader("Cache-Control", "no-cache")
            resp
        } catch (_: IOException) {
            newFixedLengthResponse(Response.Status.NOT_FOUND, MIME_PLAINTEXT, "Not Found")
        }
    }

    private fun guessMime(path: String): String = when {
        path.endsWith(".html") -> "text/html; charset=utf-8"
        path.endsWith(".css") -> "text/css; charset=utf-8"
        path.endsWith(".js") -> "application/javascript; charset=utf-8"
        path.endsWith(".json") || path.endsWith(".webmanifest") -> "application/manifest+json; charset=utf-8"
        path.endsWith(".svg") -> "image/svg+xml"
        path.endsWith(".png") -> "image/png"
        path.endsWith(".jpg") || path.endsWith(".jpeg") -> "image/jpeg"
        path.endsWith(".webp") -> "image/webp"
        else -> "application/octet-stream"
    }

    private fun jsonOk(json: JSONObject): Response {
        val resp = newFixedLengthResponse(Response.Status.OK, "application/json; charset=utf-8", json.toString())
        resp.addHeader("Cache-Control", "no-store")
        return withCors(resp)
    }

    private fun jsonError(status: Response.Status, detail: String): Response {
        val json = JSONObject().put("detail", detail)
        val resp = newFixedLengthResponse(status, "application/json; charset=utf-8", json.toString())
        resp.addHeader("Cache-Control", "no-store")
        return withCors(resp)
    }

    private fun withCors(resp: Response): Response {
        resp.addHeader("Access-Control-Allow-Origin", "*")
        resp.addHeader("Access-Control-Allow-Methods", "GET, POST, HEAD, OPTIONS")
        resp.addHeader("Access-Control-Allow-Headers", "*")
        resp.addHeader(
            "Access-Control-Expose-Headers",
            "Content-Range, Accept-Ranges, Content-Length, X-Sonora-Codec, X-Sonora-Bitrate, X-Sonora-SampleRate, X-Sonora-Loudness, X-Sonora-Cache, X-Sonora-Resolve-Ms"
        )
        return resp
    }

    private fun parseClientRange(header: String?): Pair<Long, Long?>? {
        if (header.isNullOrBlank()) return null
        val match = RANGE_RE.matchEntire(header.trim()) ?: return null
        val start = match.groupValues[1].toLongOrNull() ?: return null
        val end = match.groupValues[2].toLongOrNull()
        return start to end
    }

    private fun parseTotalFromContentRange(header: String?): Long? {
        if (header.isNullOrBlank()) return null
        val slash = header.lastIndexOf('/')
        if (slash < 0 || slash + 1 >= header.length) return null
        return header.substring(slash + 1).trim().toLongOrNull()
    }

    private class SequentialRangeInputStream(
        private val source: String,
        private val id: String,
        initialUrl: String,
        initialUserAgent: String,
        initialResponse: okhttp3.Response,
        initialStream: InputStream,
        private var nextOffset: Long,
        private val endOffset: Long,
        private val chunkSize: Long = CHUNK_SIZE,
        private val videoQuality: String? = null
    ) : InputStream() {
        @Volatile
        private var activeUrl: String = initialUrl
        @Volatile
        private var activeUserAgent: String = initialUserAgent
        private var currentResponse: okhttp3.Response? = initialResponse
        private var currentStream: InputStream? = initialStream
        @Volatile
        private var closed = false

        private fun closeCurrent() {
            try {
                currentStream?.close()
            } catch (_: Exception) {
            }
            try {
                currentResponse?.close()
            } catch (_: Exception) {
            }
            currentStream = null
            currentResponse = null
        }

        private fun openNextChunk(): Boolean {
            closeCurrent()
            if (closed || nextOffset > endOffset) return false
            val start = nextOffset
            val end = minOf(start + chunkSize - 1, endOffset)
            var lastErr: Exception? = null

            for (attempt in 0 until 3) {
                if (closed) return false
                try {
                    val targetUrl = activeUrl
                    val useQuery = attempt == 1
                    val cookieHdr = SonoraExtractor.downloader.getCookieHeaderForUrl(targetUrl)
                    val req = if (useQuery) {
                        val sep = if (targetUrl.contains("?")) "&" else "?"
                        Request.Builder()
                            .url("${targetUrl}${sep}range=$start-$end")
                            .header("User-Agent", activeUserAgent)
                            .header("Accept-Encoding", "identity")
                            .apply { if (cookieHdr.isNotEmpty()) header("Cookie", cookieHdr) }
                            .build()
                    } else {
                        Request.Builder()
                            .url(targetUrl)
                            .header("User-Agent", activeUserAgent)
                            .header("Accept-Encoding", "identity")
                            .header("Range", "bytes=$start-$end")
                            .apply { if (cookieHdr.isNotEmpty()) header("Cookie", cookieHdr) }
                            .build()
                    }
                    val resp = SonoraExtractor.downloader.streamClient.newCall(req).execute()
                    if (resp.isSuccessful || resp.code == 206) {
                        val bodyStream = resp.body?.byteStream()
                        if (bodyStream != null) {
                            val len = resp.header("Content-Length")?.toLongOrNull() ?: (end - start + 1)
                            nextOffset = start + len
                            currentResponse = resp
                            currentStream = bodyStream
                            return true
                        }
                        resp.close()
                        lastErr = IOException("Empty chunk body ($start-$end)")
                    } else {
                        val code = resp.code
                        resp.close()
                        lastErr = IOException("Chunk HTTP $code ($start-$end)")
                        lastStreamError = "chunk $code ($start-$end) [$source:$id] vis=${SonoraExtractor.lastVisitorSource}"
                        if (code in listOf(401, 403, 410) && attempt == 1) {
                            try {
                                if (videoQuality != null) {
                                    SonoraExtractor.invalidateVideo(id)
                                    val freshVideo = SonoraExtractor.resolveVideo(id, forceRefresh = true)
                                    val pickedFresh = SonoraExtractor.pickVideoStream(freshVideo, videoQuality)
                                    activeUrl = pickedFresh.url
                                } else {
                                    SonoraExtractor.clearStreamCache()
                                    val fresh = SonoraExtractor.resolveAudioStreams(source, id, forceRefresh = true)
                                    if (fresh.isNotEmpty()) {
                                        activeUrl = fresh.first().url
                                        activeUserAgent = fresh.first().userAgent
                                    }
                                }
                            } catch (re: Exception) {
                                Log.w(TAG, "Stream URL refresh failed during chunk ($source:$id): ${re.message}")
                            }
                        }
                    }
                } catch (e: Exception) {
                    lastErr = e
                    lastStreamError = "chunk ex (${e.message}) [$source:$id]"
                }
            }
            throw lastErr ?: IOException("Chunk failed ($start-$end)")
        }

        override fun read(): Int {
            while (!closed) {
                val s = currentStream
                if (s != null) {
                    val b = s.read()
                    if (b != -1) return b
                }
                if (!openNextChunk()) return -1
            }
            return -1
        }

        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (len == 0) return 0
            while (!closed) {
                val s = currentStream
                if (s != null) {
                    val n = s.read(b, off, len)
                    if (n != -1) return n
                }
                if (!openNextChunk()) return -1
            }
            return -1
        }

        override fun close() {
            closed = true
            closeCurrent()
            super.close()
        }
    }

    companion object {
        private const val TAG = "LocalSonoraServer"
        const val PORT = 8787
        @Volatile
        var lastStreamError: String = ""
        private const val CHUNK_SIZE = 8L * 1024L * 1024L
        private const val VIDEO_FIRST_CHUNK = 512L * 1024L
        private const val VIDEO_RANGE_CHUNK = 4L * 1024L * 1024L
        private const val BACKUP_TTL_MS = 10 * 60 * 1000L
        private val BACKUP_TOKEN_RE = Regex("^[A-Za-z0-9_-]{4,24}$")
        private const val TRANSFER_RELAY_BASE = "https://ntfy.sh"
        private const val TRANSFER_MAX_BYTES = 4 * 1024 * 1024
        private val TRANSFER_TOPIC_RE = Regex("^sonora-bk-[a-f0-9]{18}$")
        private val backupStore = ConcurrentHashMap<String, Pair<Long, String>>()
        private val RANGE_RE = Regex("^bytes=(\\d+)-(\\d*)$", RegexOption.IGNORE_CASE)
        private val HLS_URI_RE = Regex("URI=\"([^\"]+)\"")
    }
}
