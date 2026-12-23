package app.sonora.android

import android.content.res.AssetManager
import android.util.Log
import fi.iki.elonen.NanoHTTPD
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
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
    port: Int = PORT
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
                uri == "/api/search" -> handleSearch(session)
                uri == "/api/related" -> handleRelated(session)
                uri == "/api/prefetch" -> handleAudioInfo(session)
                uri == "/api/audio-info" -> handleAudioInfo(session)
                uri == "/api/backup" && method == Method.POST -> handleBackupCreate(session)
                uri.startsWith("/api/backup/") && method == Method.GET -> handleBackupGet(uri.removePrefix("/api/backup/"))
                uri == "/api/cookies/status" -> handleCookiesStatus()
                uri == "/api/cookies/upload" && method == Method.POST -> handleCookiesUpload(session)
                uri == "/api/cookies/clear" && method == Method.POST -> handleCookiesClear()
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
            val result = SonoraExtractor.resolveAudioStreamsWithMeta(source, id)
            val resolved = result.streams.first()
            val audio = JSONObject().apply {
                put("ext", resolved.ext)
                put("abr", resolved.bitrate)
                put("mime", resolved.mimeType)
                put("codec", resolved.ext)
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

    private fun handleStream(session: IHTTPSession): Response {
        val params = session.parameters
        val source = params["source"]?.firstOrNull()?.lowercase().orEmpty()
        val id = params["id"]?.firstOrNull().orEmpty().trim()
        if ((source != "youtube" && source != "soundcloud") || id.isEmpty()) {
            return jsonError(Response.Status.BAD_REQUEST, "Parámetros de pista no válidos.")
        }

        val rangeHeader = session.headers["range"]
        val isHead = session.method == Method.HEAD
        return try {
            val result = SonoraExtractor.resolveAudioStreamsWithMeta(source, id)
            val resp = proxyAudioCandidates(source, id, result.streams, rangeHeader, isHead = isHead, retried = false)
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
        isHead: Boolean,
        retried: Boolean
    ): Response {
        var lastCode = 502
        for (resolved in candidates) {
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

            // Parseamos el Range del cliente (si lo hay). Siempre pedimos a YouTube en bloques acotados
            // de 512 KB en paralelo para evitar el throttling de ~30 KB/s de googlevideo.com en GET abiertos.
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
                upstream.close()
                continue
            }

            val contentType = upstream.header("Content-Type") ?: resolved.mimeType
            val upstreamRange = upstream.header("Content-Range")
            val totalSize = parseTotalFromContentRange(upstreamRange)
                ?: if (upstream.code == 200) (upstream.header("Content-Length")?.toLongOrNull() ?: -1L) else -1L

            val firstBytes = try {
                upstream.use { it.body?.bytes() }
            } catch (e: Exception) {
                Log.w(TAG, "First chunk read failed for $source:$id: ${e.message}")
                null
            }
            if (firstBytes == null || firstBytes.isEmpty()) {
                continue
            }

            val finalEnd = when {
                reqEnd != null && totalSize > 0 -> minOf(reqEnd, totalSize - 1)
                totalSize > 0 -> totalSize - 1
                else -> reqStart + firstBytes.size - 1
            }
            val responseLength = (finalEnd - reqStart + 1).coerceAtLeast(firstBytes.size.toLong())
            val nextStart = reqStart + firstBytes.size

            val inputStream: InputStream = if (nextStart <= finalEnd && totalSize > 0) {
                ParallelRangeInputStream(
                    source = source,
                    id = id,
                    initialUrl = resolved.url,
                    initialUserAgent = resolved.userAgent,
                    firstChunk = firstBytes,
                    nextOffset = nextStart,
                    endOffset = finalEnd
                )
            } else {
                ByteArrayInputStream(firstBytes)
            }

            val status = if (clientWantedRange) Response.Status.PARTIAL_CONTENT else Response.Status.OK
            val resp = newFixedLengthResponse(status, contentType, inputStream, responseLength)
            resp.addHeader("Accept-Ranges", "bytes")
            resp.addHeader("Cache-Control", "no-store")
            resp.addHeader("Connection", "close")
            resp.addHeader("X-Sonora-Codec", resolved.ext.uppercase())
            if (resolved.bitrate > 0) {
                resp.addHeader("X-Sonora-Bitrate", resolved.bitrate.toString())
            }
            if (clientWantedRange && totalSize > 0) {
                resp.addHeader("Content-Range", "bytes $reqStart-$finalEnd/$totalSize")
            }
            return withCors(resp)
        }

        if (!retried) {
            SonoraExtractor.invalidateStream(source, id)
            val fresh = SonoraExtractor.resolveAudioStreams(source, id, forceRefresh = true)
            return proxyAudioCandidates(source, id, fresh, rangeHeader, isHead = isHead, retried = true)
        }

        return jsonError(Response.Status.INTERNAL_ERROR, "La fuente de audio respondió $lastCode.")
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
            "Content-Range, Accept-Ranges, Content-Length, X-Sonora-Codec, X-Sonora-Bitrate, X-Sonora-Cache, X-Sonora-Resolve-Ms"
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

    private class ParallelRangeInputStream(
        private val source: String,
        private val id: String,
        initialUrl: String,
        initialUserAgent: String,
        firstChunk: ByteArray,
        private var nextOffset: Long,
        private val endOffset: Long
    ) : InputStream() {
        @Volatile
        private var activeUrl: String = initialUrl
        @Volatile
        private var activeUserAgent: String = initialUserAgent
        private var currentBuf: ByteArray? = firstChunk
        private var currentPos: Int = 0
        private val pending = ArrayDeque<Future<ByteArray>>()
        @Volatile
        private var closed = false

        init {
            fillWindow()
        }

        private fun fillWindow() {
            while (!closed && pending.size < PARALLEL_CHUNKS && nextOffset <= endOffset) {
                val start = nextOffset
                val end = minOf(start + CHUNK_SIZE - 1, endOffset)
                nextOffset = end + 1
                pending.addLast(chunkPool.submit<ByteArray> { fetchChunk(start, end) })
            }
        }

        private fun fetchRangeOnce(targetUrl: String, start: Long, end: Long, useQueryRange: Boolean): Pair<Int, ByteArray?> {
            val cookieHdr = SonoraExtractor.downloader.getCookieHeaderForUrl(targetUrl)
            val ua = activeUserAgent
            val req = if (useQueryRange) {
                val sep = if (targetUrl.contains("?")) "&" else "?"
                Request.Builder()
                    .url("${targetUrl}${sep}range=$start-$end")
                    .header("User-Agent", ua)
                    .header("Accept-Encoding", "identity")
                    .apply { if (cookieHdr.isNotEmpty()) header("Cookie", cookieHdr) }
                    .build()
            } else {
                Request.Builder()
                    .url(targetUrl)
                    .header("User-Agent", ua)
                    .header("Accept-Encoding", "identity")
                    .header("Range", "bytes=$start-$end")
                    .apply { if (cookieHdr.isNotEmpty()) header("Cookie", cookieHdr) }
                    .build()
            }
            SonoraExtractor.downloader.streamClient.newCall(req).execute().use { resp ->
                if (resp.isSuccessful || resp.code == 206) {
                    return resp.code to (resp.body?.bytes() ?: ByteArray(0))
                }
                return resp.code to null
            }
        }

        private fun fetchChunk(start: Long, end: Long): ByteArray {
            var lastErr: Exception? = null
            // Estrategia anti-403 de googlevideo.com:
            // 1) Range header en URL activa
            // 2) Query ?range=start-end (formato nativo de YouTube) si dio 403/401/410
            // 3) Refrescar URL del stream desde NewPipeExtractor y reintentar
            for (attempt in 0 until 3) {
                if (closed) return ByteArray(0)
                try {
                    val urlNow = activeUrl
                    val useQuery = attempt == 1
                    val (code, bytes) = fetchRangeOnce(urlNow, start, end, useQueryRange = useQuery)
                    if (bytes != null) return bytes
                    lastErr = IOException("Chunk HTTP $code ($start-$end)")
                    if (code in listOf(401, 403, 410) && attempt == 1) {
                        try {
                            SonoraExtractor.invalidateStream(source, id)
                            val fresh = SonoraExtractor.resolveAudioStreams(source, id, forceRefresh = true)
                            if (fresh.isNotEmpty()) {
                                activeUrl = fresh.first().url
                                activeUserAgent = fresh.first().userAgent
                            }
                        } catch (re: Exception) {
                            Log.w(TAG, "Stream URL refresh failed during chunk ($source:$id): ${re.message}")
                        }
                    }
                } catch (e: Exception) {
                    lastErr = e
                }
            }
            throw lastErr ?: IOException("Chunk failed ($start-$end)")
        }

        private fun ensureBuffer(): Boolean {
            while (true) {
                val buf = currentBuf
                if (buf != null && currentPos < buf.size) return true
                if (closed || pending.isEmpty()) return false
                val nextFuture = pending.removeFirst()
                fillWindow()
                val nextBytes = try {
                    nextFuture.get()
                } catch (e: Exception) {
                    throw IOException("Error descargando bloque de audio: ${e.message}", e)
                }
                if (nextBytes.isEmpty()) return false
                currentBuf = nextBytes
                currentPos = 0
            }
        }

        override fun read(): Int {
            if (!ensureBuffer()) return -1
            val buf = currentBuf ?: return -1
            return buf[currentPos++].toInt() and 0xFF
        }

        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (len == 0) return 0
            if (!ensureBuffer()) return -1
            val buf = currentBuf ?: return -1
            val toCopy = minOf(len, buf.size - currentPos)
            System.arraycopy(buf, currentPos, b, off, toCopy)
            currentPos += toCopy
            return toCopy
        }

        override fun close() {
            closed = true
            while (pending.isNotEmpty()) {
                pending.removeFirst().cancel(true)
            }
            currentBuf = null
            super.close()
        }
    }

    companion object {
        private const val TAG = "LocalSonoraServer"
        const val PORT = 8787
        private const val CHUNK_SIZE = 768L * 1024L
        private const val PARALLEL_CHUNKS = 2
        private const val BACKUP_TTL_MS = 10 * 60 * 1000L
        private val BACKUP_TOKEN_RE = Regex("^[A-Za-z0-9_-]{4,24}$")
        private val backupStore = ConcurrentHashMap<String, Pair<Long, String>>()
        private val RANGE_RE = Regex("^bytes=(\\d+)-(\\d*)$", RegexOption.IGNORE_CASE)
        private val chunkPool = Executors.newFixedThreadPool(8) { r ->
            Thread(r, "sonora-chunk").apply { isDaemon = true }
        }
    }
}
