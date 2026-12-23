package app.sonora.android

import android.util.Log
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import org.schabi.newpipe.extractor.MediaFormat
import org.schabi.newpipe.extractor.NewPipe
import org.schabi.newpipe.extractor.ServiceList
import org.schabi.newpipe.extractor.StreamingService
import org.schabi.newpipe.extractor.localization.ContentCountry
import org.schabi.newpipe.extractor.localization.Localization
import org.schabi.newpipe.extractor.playlist.PlaylistInfo
import org.schabi.newpipe.extractor.search.SearchInfo
import org.schabi.newpipe.extractor.stream.AudioStream
import org.schabi.newpipe.extractor.stream.DeliveryMethod
import org.schabi.newpipe.extractor.stream.StreamInfo
import org.schabi.newpipe.extractor.stream.StreamInfoItem
import org.schabi.newpipe.extractor.stream.StreamType
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutionException

data class TrackItem(
    val source: String,
    val id: String,
    val title: String,
    val artist: String,
    val duration: Int,
    val artwork: String,
    val pageUrl: String,
    val playCount: Long = 0L,
    val genre: String = ""
) {
    fun toJson(): JSONObject = JSONObject().apply {
        put("source", source)
        put("id", id)
        put("title", title)
        put("artist", artist)
        put("duration", duration)
        put("artwork", artwork)
        put("pageUrl", pageUrl)
        put("playCount", playCount)
        put("genre", genre)
    }
}

data class ResolvedStream(
    val url: String,
    val mimeType: String,
    val expiresAtMs: Long,
    val ext: String = "m4a",
    val bitrate: Int = 128,
    val userAgent: String = NewPipeDownloader.USER_AGENT,
    val isHlsManifest: Boolean = false,
    val codec: String = "",
    val sampleRate: Int = 0,
    val loudnessDb: Double? = null
)

object SonoraExtractor {

    private const val TAG = "SonoraExtractor"
    private const val SEARCH_TTL_MS = 5 * 60 * 1000L
    private const val DISCOVER_TTL_MS = 30 * 60 * 1000L
    private const val STREAM_TTL_MS = 2 * 60 * 60 * 1000L
    private const val STREAM_CACHE_MAX = 150
    private const val VISITOR_DATA_TTL_MS = 30 * 60 * 1000L
    private const val VISIONOS_UA =
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_7_3) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15"

    @Volatile
    private var cachedVisitorData: String = ""
    @Volatile
    private var cachedVisitorDataAtMs: Long = 0L
    @Volatile
    var lastVisitorSource: String = "none"
    private val visitorLock = Any()

    data class StreamResolveResult(
        val streams: List<ResolvedStream>,
        val cacheState: String,
        val resolveMs: Long
    )

    private data class CachedStreams(
        val storedAtMs: Long,
        val streams: List<ResolvedStream>
    )

    @Volatile
    private var initialized = false

    val downloader: NewPipeDownloader = NewPipeDownloader()

    private val searchCache = ConcurrentHashMap<String, Pair<Long, List<TrackItem>>>()
    private val searchInflight = ConcurrentHashMap<String, CompletableFuture<List<TrackItem>>>()
    private val discoverCache = ConcurrentHashMap<String, Pair<Long, List<TrackItem>>>()
    private val relatedCache = ConcurrentHashMap<String, Pair<Long, List<TrackItem>>>()
    private val streamCache = ConcurrentHashMap<String, CachedStreams>()
    private val streamInflight = ConcurrentHashMap<String, CompletableFuture<List<ResolvedStream>>>()
    private val soundcloudUrlMap = ConcurrentHashMap<String, String>()

    private fun pruneStreamCache(now: Long) {
        streamCache.entries.removeIf { (_, entry) -> entry.streams.none { it.expiresAtMs > now } }
        val excess = streamCache.size - STREAM_CACHE_MAX
        if (excess > 0) {
            streamCache.entries
                .sortedBy { it.value.storedAtMs }
                .take(excess)
                .forEach { streamCache.remove(it.key) }
        }
    }

    private val ytChartPlaylists = mapOf(
        "week" to "https://www.youtube.com/playlist?list=PL4fGSI1pDJn6puJdseH2Rt9sMvt9E2M4i",
        "month" to "https://www.youtube.com/playlist?list=PL4fGSI1pDJn5kI81J1fYWK5eZRl1zJ5kM",
        "allTime" to "https://www.youtube.com/playlist?list=PL4fGSI1pDJn6O1LS0XSdF3RyO0Rq_LDeI"
    )

    private val ytDiscoverGenres = mapOf(
        "Latin" to ("Latino" to "musica latina reggaeton"),
        "Pop" to ("Pop" to "pop music"),
        "Electronic" to ("Electrónica" to "electronic edm music"),
        "Hip-Hop/Rap" to ("Hip-Hop" to "hip hop rap"),
        "Lo-Fi" to ("Lo-Fi" to "lofi hip hop beats"),
        "Rock" to ("Rock" to "rock music"),
        "House" to ("House" to "house music"),
        "Techno" to ("Techno" to "techno music"),
        "Dubstep" to ("Dubstep" to "dubstep bass"),
        "Drum & Bass" to ("Drum & Bass" to "drum and bass dnb"),
        "Trap" to ("Trap" to "trap music"),
        "R&B/Soul" to ("R&B / Soul" to "r&b soul music"),
        "Alternative" to ("Alternativa" to "indie alternative rock"),
        "Metal" to ("Metal" to "heavy metal rock"),
        "Ambient" to ("Ambient" to "ambient chill music"),
        "Folk" to ("Folk" to "indie folk acoustic"),
        "Soundtrack" to ("Soundtrack" to "epic soundtrack score")
    )

    private val ytTimeSuffix = mapOf(
        "week" to "new hits official audio",
        "month" to "top hits official music video",
        "allTime" to "best songs official audio"
    )

    @Synchronized
    fun ensureInitialized() {
        if (initialized) return
        NewPipe.init(downloader, Localization.DEFAULT, ContentCountry.DEFAULT)
        initialized = true
    }

    private val discoverLock = Any()

    private val ytIdRegex = Regex("(?:[?&]v=|youtu\\.be/|/shorts/|/embed/)([A-Za-z0-9_-]{6,20})")

    private fun extractYouTubeId(url: String): String {
        val m = ytIdRegex.find(url)
        return m?.groupValues?.getOrNull(1) ?: ""
    }

    private fun bestThumbnail(item: StreamInfoItem): String {
        val best = item.thumbnails.maxByOrNull { it.width * it.height }
        return best?.url ?: ""
    }

    private fun normalizeItem(source: String, item: StreamInfoItem, genre: String = ""): TrackItem? {
        if (item.streamType == StreamType.LIVE_STREAM || item.streamType == StreamType.AUDIO_LIVE_STREAM) {
            return null
        }
        val url = item.url ?: return null
        val title = (item.name ?: "Sin título").replace(Regex("\\s+"), " ").trim().ifEmpty { "Sin título" }
        val duration = if (item.duration > 0) item.duration.toInt() else 0
        val views = if (item.viewCount > 0) item.viewCount else 0L

        if (source == "youtube") {
            val id = extractYouTubeId(url)
            if (id.length < 6) return null
            val artist = (item.uploaderName ?: "YouTube").trim().ifEmpty { "YouTube" }
            val artwork = "https://i.ytimg.com/vi/$id/hqdefault.jpg"
            return TrackItem(
                source = "youtube",
                id = id,
                title = title.take(200),
                artist = artist.take(160),
                duration = duration,
                artwork = artwork,
                pageUrl = "https://www.youtube.com/watch?v=$id",
                playCount = views,
                genre = genre
            )
        } else {
            // SoundCloud: generamos un ID estable basado en el path y guardamos la URL real.
            val id = "sc_" + Math.abs(url.hashCode()).toString()
            soundcloudUrlMap[id] = url
            val artist = (item.uploaderName ?: "SoundCloud").trim().ifEmpty { "SoundCloud" }
            val artwork = bestThumbnail(item)
            return TrackItem(
                source = "soundcloud",
                id = id,
                title = title.take(200),
                artist = artist.take(160),
                duration = duration,
                artwork = artwork,
                pageUrl = url,
                playCount = views,
                genre = genre
            )
        }
    }

    fun search(source: String, query: String, limit: Int): Pair<Boolean, List<TrackItem>> {
        ensureInitialized()
        val src = source.lowercase()
        val cleanQuery = query.trim().replace(Regex("\\s+"), " ").take(120)
        val count = limit.coerceIn(1, 30)
        val key = "$src|${cleanQuery.lowercase()}|$count"
        val now = System.currentTimeMillis()

        searchCache[key]?.let { (ts, items) ->
            if (now - ts < SEARCH_TTL_MS) return true to items
        }

        searchInflight[key]?.let { existing ->
            val items = try {
                existing.get()
            } catch (e: ExecutionException) {
                throw (e.cause ?: e)
            }
            return true to items
        }

        val mine = CompletableFuture<List<TrackItem>>()
        val previous = searchInflight.putIfAbsent(key, mine)
        if (previous != null) {
            val items = try {
                previous.get()
            } catch (e: ExecutionException) {
                throw (e.cause ?: e)
            }
            return true to items
        }

        try {
            val service: StreamingService = if (src == "soundcloud") ServiceList.SoundCloud else ServiceList.YouTube
            val qh = service.searchQHFactory.fromQuery(cleanQuery)
            val info = SearchInfo.getInfo(service, qh)
            val results = mutableListOf<TrackItem>()
            val seen = HashSet<String>()
            for (raw in info.relatedItems) {
                if (raw !is StreamInfoItem) continue
                val item = normalizeItem(src, raw) ?: continue
                if (seen.add(item.id)) {
                    results.add(item)
                    if (results.size >= count) break
                }
            }
            searchCache[key] = System.currentTimeMillis() to results
            mine.complete(results)
            return false to results
        } catch (t: Throwable) {
            mine.completeExceptionally(t)
            throw t
        } finally {
            searchInflight.remove(key, mine)
        }
    }

    fun discover(genre: String, period: String, limit: Int): Pair<Boolean, List<TrackItem>> {
        ensureInitialized()
        val cleanGenre = genre.trim().take(60)
        val cleanPeriod = if (period in listOf("week", "month", "allTime")) period else "week"
        val count = limit.coerceIn(1, 30)
        val key = "${cleanGenre.lowercase()}|$cleanPeriod|$count"
        val now = System.currentTimeMillis()

        discoverCache[key]?.let { (ts, items) ->
            if (now - ts < DISCOVER_TTL_MS) return true to items
        }

        synchronized(discoverLock) {
            val nowLocked = System.currentTimeMillis()
            discoverCache[key]?.let { (ts, items) ->
                if (nowLocked - ts < DISCOVER_TTL_MS) return true to items
            }

            val results = if (cleanGenre.isEmpty()) {
                discoverCharts(cleanPeriod, count)
            } else {
                discoverGenre(cleanGenre, cleanPeriod, count)
            }

            discoverCache[key] = System.currentTimeMillis() to results
            return false to results
        }
    }

    private fun discoverCharts(period: String, limit: Int): List<TrackItem> {
        val playlistUrl = ytChartPlaylists[period]
        if (playlistUrl != null) {
            try {
                val info = PlaylistInfo.getInfo(ServiceList.YouTube, playlistUrl)
                val items = filterDiscoverItems(info.relatedItems, limit, "Top YouTube", 900)
                if (items.isNotEmpty()) return items
            } catch (e: Exception) {
                Log.w(TAG, "Chart playlist failed ($period), falling back to search", e)
            }
        }
        val q = "top music ${ytTimeSuffix[period] ?: "new hits official audio"}"
        val info = SearchInfo.getInfo(ServiceList.YouTube, ServiceList.YouTube.searchQHFactory.fromQuery(q))
        return filterDiscoverItems(info.relatedItems, limit, "Top YouTube", 900)
    }

    private fun discoverGenre(genre: String, period: String, limit: Int): List<TrackItem> {
        val (label, baseQuery) = ytDiscoverGenres[genre] ?: (genre to "$genre music")
        val suffix = ytTimeSuffix[period] ?: "new hits official audio"
        val maxDur = if (genre == "Lo-Fi" || genre == "Ambient") 1800 else 900
        val q = "$baseQuery $suffix"
        val info = SearchInfo.getInfo(ServiceList.YouTube, ServiceList.YouTube.searchQHFactory.fromQuery(q))
        return filterDiscoverItems(info.relatedItems, limit, label, maxDur)
    }

    private fun filterDiscoverItems(
        rawItems: List<*>,
        limit: Int,
        genreLabel: String,
        maxDuration: Int
    ): List<TrackItem> {
        val results = mutableListOf<TrackItem>()
        val seen = HashSet<String>()
        for (raw in rawItems) {
            if (raw !is StreamInfoItem) continue
            val item = normalizeItem("youtube", raw, genreLabel) ?: continue
            if (item.duration in 45..maxDuration && seen.add(item.id)) {
                results.add(item)
                if (results.size >= limit) break
            }
        }
        return results
    }

    private fun normalizePrefer(prefer: String?): String {
        return if (prefer?.trim()?.lowercase() == "aac") "aac" else "opus"
    }

    private fun normalizeCodec(rawMime: String, ext: String): String {
        val m = rawMime.lowercase()
        return when {
            m.contains("opus") -> "OPUS"
            m.contains("mp4a") || m.contains("aac") -> "AAC"
            m.contains("mpeg") || m.contains("mp3") -> "MP3"
            m.contains("vorbis") -> "VORBIS"
            m.contains("flac") -> "FLAC"
            else -> when (ext.lowercase()) {
                "webm", "opus" -> "OPUS"
                "m4a", "mp4", "aac" -> "AAC"
                "mp3" -> "MP3"
                "ogg" -> "OGG"
                "flac" -> "FLAC"
                else -> ext.uppercase().ifEmpty { "AAC" }
            }
        }
    }

    fun resolveAudioStreamsWithMeta(
        source: String,
        id: String,
        prefer: String = "opus",
        forceRefresh: Boolean = false
    ): StreamResolveResult {
        ensureInitialized()
        val src = source.lowercase()
        val pref = if (src == "youtube") normalizePrefer(prefer) else "default"
        val cacheKey = "$src:$id:$pref"
        val now = System.currentTimeMillis()

        if (!forceRefresh) {
            streamCache[cacheKey]?.let { cached ->
                val valid = cached.streams.filter { it.expiresAtMs > now }
                if (valid.isNotEmpty()) {
                    streamCache[cacheKey] = CachedStreams(now, valid)
                    return StreamResolveResult(valid, "hit", 0L)
                }
                streamCache.remove(cacheKey)
            }
        } else {
            streamCache.remove(cacheKey)
        }

        val startedNs = System.nanoTime()
        if (!forceRefresh) {
            streamInflight[cacheKey]?.let { existing ->
                val list = awaitFuture(existing)
                val waitMs = ((System.nanoTime() - startedNs) / 1_000_000L).coerceAtLeast(0L)
                return StreamResolveResult(list, "inflight", waitMs)
            }
        }

        val mine = CompletableFuture<List<ResolvedStream>>()
        val previous = if (forceRefresh) null else streamInflight.putIfAbsent(cacheKey, mine)
        if (previous != null) {
            val list = awaitFuture(previous)
            val waitMs = ((System.nanoTime() - startedNs) / 1_000_000L).coerceAtLeast(0L)
            return StreamResolveResult(list, "inflight", waitMs)
        }

        try {
            val resolved = extractAudioStreamsNow(src, id, pref)
            val doneAt = System.currentTimeMillis()
            streamCache[cacheKey] = CachedStreams(doneAt, resolved)
            pruneStreamCache(doneAt)
            mine.complete(resolved)
            val waitMs = ((System.nanoTime() - startedNs) / 1_000_000L).coerceAtLeast(0L)
            return StreamResolveResult(resolved, "miss", waitMs)
        } catch (t: Throwable) {
            mine.completeExceptionally(t)
            throw t
        } finally {
            streamInflight.remove(cacheKey, mine)
        }
    }

    private fun awaitFuture(future: CompletableFuture<List<ResolvedStream>>): List<ResolvedStream> {
        return try {
            future.get()
        } catch (e: ExecutionException) {
            throw (e.cause ?: e)
        }
    }

    private val visitorDataRegex = Regex("\"(?:VISITOR_DATA|visitorData)\"\\s*:\\s*\"([^\"]+)\"")

    private fun parseSwJsVisitorData(raw: String): String {
        val cleaned = if (raw.startsWith(")]}'")) raw.substring(4).trim() else raw.trim()
        if (cleaned.isEmpty()) return ""
        return try {
            val root = JSONArray(cleaned)
            val entry = root.optJSONArray(0)
                ?.optJSONArray(2)
                ?.optJSONArray(0)
                ?.optJSONArray(0)
            entry?.optString(13, "").orEmpty().trim()
        } catch (_: Exception) {
            ""
        }
    }

    private fun fetchVisionOsVisitorData(cookieHdr: String, authHdr: String): String {
        val now = System.currentTimeMillis()
        val cached = cachedVisitorData
        if (cached.isNotEmpty() && now - cachedVisitorDataAtMs < VISITOR_DATA_TTL_MS) {
            return cached
        }
        synchronized(visitorLock) {
            val nowLocked = System.currentTimeMillis()
            if (cachedVisitorData.isNotEmpty() && nowLocked - cachedVisitorDataAtMs < VISITOR_DATA_TTL_MS) {
                return cachedVisitorData
            }
            var visitorData = ""
            var source = "none"

            // 1) /sw.js_data (~3 KB, <100 ms): devuelve el VISITOR_DATA exacto de la sesión iniciada
            // sin descargar el HTML de 1.2 MB de youtube.com (evita timeouts en red móvil).
            try {
                val swReq = Request.Builder()
                    .url("https://www.youtube.com/sw.js_data")
                    .header("User-Agent", VISIONOS_UA)
                    .header("Origin", "https://www.youtube.com")
                    .apply {
                        if (cookieHdr.isNotEmpty()) header("Cookie", cookieHdr)
                        if (authHdr.isNotEmpty()) {
                            header("Authorization", authHdr)
                            header("X-Goog-AuthUser", "0")
                        }
                    }
                    .get()
                    .build()
                downloader.client.newCall(swReq).execute().use { resp ->
                    if (resp.isSuccessful) {
                        val txt = resp.body?.string().orEmpty()
                        visitorData = parseSwJsVisitorData(txt)
                        if (visitorData.isNotEmpty()) source = "sw.js_data"
                    }
                }
            } catch (_: Exception) {
            }

            // 2) Respaldo: página principal de youtube.com
            if (visitorData.isEmpty()) {
                try {
                    val homeReq = Request.Builder()
                        .url("https://www.youtube.com/")
                        .header("User-Agent", NewPipeDownloader.USER_AGENT)
                        .apply { if (cookieHdr.isNotEmpty()) header("Cookie", cookieHdr) }
                        .get()
                        .build()
                    downloader.client.newCall(homeReq).execute().use { resp ->
                        if (resp.isSuccessful) {
                            val html = resp.body?.string().orEmpty()
                            visitorData = visitorDataRegex.find(html)?.groupValues?.getOrNull(1).orEmpty()
                            if (visitorData.isNotEmpty()) source = "homepage"
                        }
                    }
                } catch (_: Exception) {
                }
            }

            // 3) Último recurso: /youtubei/v1/visitor_id
            if (visitorData.isEmpty()) {
                val payload = JSONObject().apply {
                    put("context", JSONObject().apply {
                        put("client", JSONObject().apply {
                            put("clientName", "VISIONOS")
                            put("clientVersion", "1.02")
                            put("hl", "en")
                        })
                    })
                }
                val reqBuilder = Request.Builder()
                    .url("https://www.youtube.com/youtubei/v1/visitor_id?prettyPrint=false")
                    .post(payload.toString().toRequestBody("application/json; charset=utf-8".toMediaType()))
                    .header("User-Agent", VISIONOS_UA)
                    .header("Content-Type", "application/json")
                    .header("Origin", "https://www.youtube.com")
                    .header("X-Origin", "https://www.youtube.com")
                if (cookieHdr.isNotEmpty()) reqBuilder.header("Cookie", cookieHdr)
                if (authHdr.isNotEmpty()) {
                    reqBuilder.header("Authorization", authHdr)
                    reqBuilder.header("X-Goog-AuthUser", "0")
                }
                visitorData = try {
                    downloader.client.newCall(reqBuilder.build()).execute().use { resp ->
                        if (!resp.isSuccessful) ""
                        else {
                            val txt = resp.body?.string().orEmpty()
                            JSONObject(txt).optJSONObject("responseContext")?.optString("visitorData", "").orEmpty()
                        }
                    }
                } catch (_: Exception) {
                    ""
                }
                if (visitorData.isNotEmpty()) source = "visitor_id"
            }

            if (visitorData.isNotEmpty()) {
                cachedVisitorData = visitorData
                cachedVisitorDataAtMs = System.currentTimeMillis()
                lastVisitorSource = source
            }
            return visitorData
        }
    }

    private fun extractYouTubeViaAuthenticatedVisionOs(videoId: String, prefer: String = "opus"): List<ResolvedStream> {
        val now = System.currentTimeMillis()
        val origin = "https://www.youtube.com"
        val cookieHdr = downloader.getCookieHeaderForUrl("https://www.youtube.com/youtubei/v1/player")
        val authHdr = downloader.buildSapisidAuthHeader(origin)
        val visitorData = fetchVisionOsVisitorData(cookieHdr, authHdr)

        val payload = JSONObject().apply {
            put("videoId", videoId)
            put("contentCheckOk", true)
            put("racyCheckOk", true)
            put("context", JSONObject().apply {
                put("client", JSONObject().apply {
                    put("clientName", "VISIONOS")
                    put("clientVersion", "1.02")
                    put("deviceMake", "Apple")
                    put("deviceModel", "RealityDevice17,1")
                    put("userAgent", VISIONOS_UA)
                    put("osName", "visionOS")
                    put("osVersion", "26.5.23O471")
                    put("hl", "en")
                    put("timeZone", "UTC")
                    put("utcOffsetMinutes", 0)
                })
            })
        }

        val reqBuilder = Request.Builder()
            .url("https://www.youtube.com/youtubei/v1/player?prettyPrint=false")
            .post(payload.toString().toRequestBody("application/json; charset=utf-8".toMediaType()))
            .header("User-Agent", VISIONOS_UA)
            .header("Content-Type", "application/json")
            .header("Accept", "application/json")
            .header("X-Youtube-Client-Name", "101")
            .header("X-Youtube-Client-Version", "1.02")
            .header("Origin", origin)
            .header("X-Origin", origin)

        if (cookieHdr.isNotEmpty()) {
            reqBuilder.header("Cookie", cookieHdr)
        }
        if (authHdr.isNotEmpty()) {
            reqBuilder.header("Authorization", authHdr)
            reqBuilder.header("X-Goog-AuthUser", "0")
        }
        if (visitorData.isNotEmpty()) {
            reqBuilder.header("X-Goog-Visitor-Id", visitorData)
        }

        val bodyStr = downloader.client.newCall(reqBuilder.build()).execute().use { resp ->
            if (!resp.isSuccessful) {
                throw IllegalStateException("InnerTube VISIONOS HTTP ${resp.code}")
            }
            resp.body?.string().orEmpty()
        }
        if (bodyStr.isBlank()) return emptyList()

        val root = JSONObject(bodyStr)
        val playability = root.optJSONObject("playabilityStatus")
        val status = playability?.optString("status", "").orEmpty()
        if (status != "OK") {
            val reason = playability?.optString("reason", "").orEmpty()
            throw IllegalStateException("YouTube $status: $reason")
        }

        val streamingData = root.optJSONObject("streamingData") ?: return emptyList()
        val loudnessRaw = root.optJSONObject("playerConfig")
            ?.optJSONObject("audioConfig")
            ?.optDouble("loudnessDb", Double.NaN)
            ?: Double.NaN
        val loudnessDb = if (!loudnessRaw.isNaN() && loudnessRaw in -30.0..30.0) {
            Math.round(loudnessRaw * 100.0) / 100.0
        } else {
            null
        }
        val preferOpus = normalizePrefer(prefer) == "opus"
        val adaptive = streamingData.optJSONArray("adaptiveFormats") ?: JSONArray()
        val candidates = mutableListOf<Pair<Int, ResolvedStream>>()

        for (i in 0 until adaptive.length()) {
            val fmt = adaptive.optJSONObject(i) ?: continue
            val url = fmt.optString("url", "").trim()
            if (url.isEmpty()) continue
            val rawMime = fmt.optString("mimeType", "").trim()
            if (!rawMime.startsWith("audio/", ignoreCase = true)) continue
            val baseMime = rawMime.substringBefore(';').trim().lowercase()
            val ext = when {
                baseMime.contains("webm") -> "webm"
                baseMime.contains("mp4") || baseMime.contains("m4a") -> "m4a"
                baseMime.contains("mpeg") -> "mp3"
                else -> "m4a"
            }
            val codec = normalizeCodec(rawMime, ext)
            val sampleRate = fmt.optString("audioSampleRate", "").toIntOrNull()
                ?: fmt.optInt("audioSampleRate", 0).takeIf { it > 0 }
                ?: if (codec == "OPUS") 48000 else 0
            val bitrateBps = fmt.optInt("averageBitrate", fmt.optInt("bitrate", 128000))
            val kbps = (bitrateBps / 1000).coerceAtLeast(32)
            var score = kbps
            score += if (preferOpus) {
                when (ext) {
                    "webm" -> 400
                    "m4a" -> 220
                    "mp3" -> 150
                    else -> 0
                }
            } else {
                when (ext) {
                    "m4a" -> 400
                    "mp3" -> 300
                    "webm" -> 150
                    else -> 0
                }
            }
            candidates.add(
                score to ResolvedStream(
                    url = url,
                    mimeType = baseMime.ifEmpty { "audio/mp4" },
                    expiresAtMs = now + STREAM_TTL_MS,
                    ext = ext,
                    bitrate = kbps,
                    userAgent = VISIONOS_UA,
                    codec = codec,
                    sampleRate = sampleRate,
                    loudnessDb = loudnessDb
                )
            )
        }

        val ordered = candidates
            .sortedByDescending { it.first }
            .map { it.second }
            .distinctBy { it.url }
            .toMutableList()

        // Respaldo HLS AAC (itag 234 / 128 kbps): YouTube no aplica el bloqueo GVS PoToken 403
        // a los segmentos HLS de VISIONOS/iOS, por lo que sirve como salvavidas infalible si los
        // adaptiveFormats devuelven HTTP 403 en el dispositivo.
        val hlsManifestUrl = streamingData.optString("hlsManifestUrl", "").trim()
        if (hlsManifestUrl.isNotEmpty()) {
            ordered.add(
                ResolvedStream(
                    url = hlsManifestUrl,
                    mimeType = "audio/aac",
                    expiresAtMs = now + STREAM_TTL_MS,
                    ext = "aac",
                    bitrate = 128,
                    userAgent = VISIONOS_UA,
                    isHlsManifest = true,
                    codec = "AAC",
                    sampleRate = 44100,
                    loudnessDb = loudnessDb
                )
            )
        }

        return ordered
    }

    private fun extractAudioStreamsNow(src: String, id: String, prefer: String = "opus"): List<ResolvedStream> {
        val now = System.currentTimeMillis()
        var authError: Throwable? = null
        if (src == "youtube" && downloader.hasCookies()) {
            try {
                val direct = extractYouTubeViaAuthenticatedVisionOs(id, prefer)
                if (direct.isNotEmpty()) {
                    return direct
                }
            } catch (e: Throwable) {
                authError = e
                Log.w(TAG, "Authenticated VISIONOS failed for $id, falling back to NewPipe: ${e.message}")
            }
        }

        val service: StreamingService
        val watchUrl: String
        if (src == "soundcloud") {
            service = ServiceList.SoundCloud
            watchUrl = soundcloudUrlMap[id]
                ?: if (id.startsWith("http")) id else throw IllegalArgumentException("Pista de SoundCloud no encontrada en caché de sesión.")
        } else {
            service = ServiceList.YouTube
            watchUrl = "https://www.youtube.com/watch?v=$id"
        }

        val info = try {
            StreamInfo.getInfo(service, watchUrl)
        } catch (e: Throwable) {
            throw (authError ?: e)
        }
        val ranked = rankAudioStreams(info.audioStreams, prefer).map { stream ->
            val mime = stream.format?.mimeType ?: "audio/mp4"
            val ext = stream.format?.suffix ?: "m4a"
            val codec = normalizeCodec(mime, ext)
            val sr = if (codec == "OPUS") 48000 else 44100
            ResolvedStream(
                url = stream.content,
                mimeType = mime,
                expiresAtMs = now + STREAM_TTL_MS,
                ext = ext,
                bitrate = if (stream.averageBitrate > 0) stream.averageBitrate else 128,
                codec = codec,
                sampleRate = sr
            )
        }
        val muxedFallback = if (ranked.isEmpty()) {
            info.videoStreams
                .filter { it.isUrl && !it.content.isNullOrBlank() && it.deliveryMethod == DeliveryMethod.PROGRESSIVE_HTTP }
                .map { stream ->
                    val mime = stream.format?.mimeType ?: "video/mp4"
                    val ext = stream.format?.suffix ?: "mp4"
                    ResolvedStream(
                        url = stream.content,
                        mimeType = mime,
                        expiresAtMs = now + STREAM_TTL_MS,
                        ext = ext,
                        bitrate = 128,
                        codec = normalizeCodec(mime, ext),
                        sampleRate = 44100
                    )
                }
        } else {
            emptyList()
        }

        val all = (ranked + muxedFallback).distinctBy { it.url }
        if (all.isEmpty()) {
            throw IllegalStateException("No se encontró un flujo de audio reproducible.")
        }
        return all
    }

    fun resolveAudioStreams(
        source: String,
        id: String,
        prefer: String = "opus",
        forceRefresh: Boolean = false
    ): List<ResolvedStream> {
        return resolveAudioStreamsWithMeta(source, id, prefer = prefer, forceRefresh = forceRefresh).streams
    }

    fun resolveAudioStream(
        source: String,
        id: String,
        prefer: String = "opus",
        forceRefresh: Boolean = false
    ): ResolvedStream {
        return resolveAudioStreams(source, id, prefer = prefer, forceRefresh = forceRefresh).first()
    }

    fun related(source: String, id: String, limit: Int): Pair<Boolean, List<TrackItem>> {
        ensureInitialized()
        val src = source.lowercase()
        val count = limit.coerceIn(1, 30)
        val key = "$src|$id|$count"
        val now = System.currentTimeMillis()

        relatedCache[key]?.let { (ts, items) ->
            if (now - ts < DISCOVER_TTL_MS) return true to items
        }

        val service: StreamingService
        val watchUrl: String
        if (src == "soundcloud") {
            service = ServiceList.SoundCloud
            watchUrl = soundcloudUrlMap[id] ?: return false to emptyList()
        } else {
            service = ServiceList.YouTube
            watchUrl = "https://www.youtube.com/watch?v=$id"
        }

        val info = StreamInfo.getInfo(service, watchUrl)
        val results = mutableListOf<TrackItem>()
        val seen = HashSet<String>().apply { add(id) }
        for (raw in info.relatedItems) {
            if (raw !is StreamInfoItem) continue
            val item = normalizeItem(src, raw) ?: continue
            if (item.duration in 45..1200 && seen.add(item.id)) {
                results.add(item)
                if (results.size >= count) break
            }
        }

        relatedCache[key] = now to results
        return false to results
    }

    fun invalidateStream(source: String, id: String) {
        val prefix = "${source.lowercase()}:$id:"
        streamCache.keys.removeIf { it.startsWith(prefix) || it == "${source.lowercase()}:$id" }
    }

    fun clearStreamCache() {
        streamCache.clear()
        cachedVisitorData = ""
        cachedVisitorDataAtMs = 0L
    }

    private fun rankAudioStreams(streams: List<AudioStream>, prefer: String = "opus"): List<AudioStream> {
        val candidates = streams.filter { it.isUrl && !it.content.isNullOrBlank() }
        if (candidates.isEmpty()) return emptyList()

        val progressive = candidates.filter { it.deliveryMethod == DeliveryMethod.PROGRESSIVE_HTTP }
        val pool = progressive.ifEmpty { candidates }
        val preferOpus = normalizePrefer(prefer) == "opus"

        return pool.sortedByDescending { stream ->
            var score = stream.averageBitrate.coerceAtLeast(0)
            score += if (preferOpus) {
                when (stream.format) {
                    MediaFormat.WEBMA_OPUS, MediaFormat.WEBMA -> 400
                    MediaFormat.M4A -> 220
                    MediaFormat.MP3 -> 150
                    else -> 0
                }
            } else {
                when (stream.format) {
                    MediaFormat.M4A -> 400
                    MediaFormat.MP3 -> 300
                    MediaFormat.WEBMA, MediaFormat.WEBMA_OPUS -> 150
                    else -> 0
                }
            }
            score
        }
    }

    fun tracksToJsonArray(tracks: List<TrackItem>): JSONArray {
        val arr = JSONArray()
        for (t in tracks) arr.put(t.toJson())
        return arr
    }
}
