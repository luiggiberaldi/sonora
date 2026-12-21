package app.sonora.android

import android.content.res.AssetManager
import android.util.Log
import fi.iki.elonen.NanoHTTPD
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.IOException

class LocalSonoraServer(
    private val assets: AssetManager,
    port: Int = PORT
) : NanoHTTPD("127.0.0.1", port) {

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
                uri == "/api/search" -> handleSearch(session)
                uri == "/api/related" -> handleRelated(session)
                uri == "/api/prefetch" -> handleAudioInfo(session)
                uri == "/api/audio-info" -> handleAudioInfo(session)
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
            put("cookies", false)
            put("sources", JSONArray().put("youtube").put("soundcloud"))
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

    private fun handleSearch(session: IHTTPSession): Response {
        val params = session.parameters
        val source = params["source"]?.firstOrNull()?.lowercase().orEmpty()
        val query = params["q"]?.firstOrNull().orEmpty().trim()
        val limit = params["limit"]?.firstOrNull()?.toIntOrNull() ?: 15

        if (source != "youtube" && source != "soundcloud") {
            return jsonError(Response.Status.BAD_REQUEST, "Fuente no válida. Usa youtube o soundcloud.")
        }
        if (query.isEmpty()) {
            return jsonError(Response.Status.BAD_REQUEST, "Escribe algo para buscar.")
        }

        return try {
            val (cached, items) = SonoraExtractor.search(source, query, limit)
            val json = JSONObject().apply {
                put("source", source)
                put("query", query)
                put("cached", cached)
                put("results", SonoraExtractor.tracksToJsonArray(items))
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
        if ((source != "youtube" && source != "soundcloud") || id.isEmpty()) {
            return jsonError(Response.Status.BAD_REQUEST, "Parámetros de pista no válidos.")
        }

        return try {
            val resolved = SonoraExtractor.resolveAudioStream(source, id)
            val audio = JSONObject().apply {
                put("ext", resolved.ext)
                put("abr", resolved.bitrate)
                put("mime", resolved.mimeType)
                put("codec", resolved.ext)
            }
            jsonOk(JSONObject().apply {
                put("ok", true)
                put("audio", audio)
            })
        } catch (e: Exception) {
            Log.w(TAG, "AudioInfo/Prefetch failed ($source:$id)", e)
            jsonOk(JSONObject().put("ok", false))
        }
    }

    private fun handleStream(session: IHTTPSession): Response {
        val params = session.parameters
        val source = params["source"]?.firstOrNull()?.lowercase().orEmpty()
        val id = params["id"]?.firstOrNull().orEmpty().trim()
        if ((source != "youtube" && source != "soundcloud") || id.isEmpty()) {
            return jsonError(Response.Status.BAD_REQUEST, "Parámetros de pista no válidos.")
        }

        val rangeHeader = session.headers["range"]
        return try {
            val resolved = SonoraExtractor.resolveAudioStream(source, id)
            proxyAudio(source, id, resolved, rangeHeader, retried = false)
        } catch (e: Exception) {
            Log.w(TAG, "Stream resolve failed ($source:$id)", e)
            jsonError(Response.Status.INTERNAL_ERROR, "No se pudo obtener el audio: ${e.message}")
        }
    }

    private fun proxyAudio(
        source: String,
        id: String,
        resolved: ResolvedStream,
        rangeHeader: String?,
        retried: Boolean
    ): Response {
        val reqBuilder = Request.Builder()
            .url(resolved.url)
            .header("User-Agent", NewPipeDownloader.USER_AGENT)
            .header("Accept-Encoding", "identity")
        if (!rangeHeader.isNullOrBlank()) {
            reqBuilder.header("Range", rangeHeader)
        }

        val upstream = SonoraExtractor.downloader.client.newCall(reqBuilder.build()).execute()

        if (upstream.code in listOf(401, 403, 404, 410) && !retried) {
            upstream.close()
            SonoraExtractor.invalidateStream(source, id)
            val fresh = SonoraExtractor.resolveAudioStream(source, id, forceRefresh = true)
            return proxyAudio(source, id, fresh, rangeHeader, retried = true)
        }

        if (!upstream.isSuccessful && upstream.code != 206) {
            val code = upstream.code
            upstream.close()
            return jsonError(Response.Status.INTERNAL_ERROR, "La fuente de audio respondió $code.")
        }

        val body = upstream.body
        if (body == null) {
            upstream.close()
            return jsonError(Response.Status.INTERNAL_ERROR, "Respuesta de audio vacía.")
        }

        val contentType = upstream.header("Content-Type") ?: resolved.mimeType
        val contentLength = upstream.header("Content-Length")?.toLongOrNull() ?: -1L
        val status = if (upstream.code == 206) Response.Status.PARTIAL_CONTENT else Response.Status.OK

        val resp = if (contentLength >= 0) {
            newFixedLengthResponse(status, contentType, body.byteStream(), contentLength)
        } else {
            newChunkedResponse(status, contentType, body.byteStream())
        }

        resp.addHeader("Accept-Ranges", "bytes")
        resp.addHeader("Cache-Control", "no-store")
        upstream.header("Content-Range")?.let { resp.addHeader("Content-Range", it) }
        return withCors(resp)
    }

    private fun handleStatic(rawUri: String): Response {
        val clean = rawUri.substringBefore("?").trimStart('/').ifEmpty { "index.html" }
        if (clean.contains("..")) {
            return newFixedLengthResponse(Response.Status.FORBIDDEN, MIME_PLAINTEXT, "Forbidden")
        }
        val assetPath = "www/$clean"
        return try {
            val bytes = assets.open(assetPath).use { it.readBytes() }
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
        resp.addHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
        resp.addHeader("Access-Control-Allow-Headers", "*")
        resp.addHeader("Access-Control-Expose-Headers", "Content-Range, Accept-Ranges, Content-Length")
        return resp
    }

    companion object {
        private const val TAG = "LocalSonoraServer"
        const val PORT = 8787
    }
}
