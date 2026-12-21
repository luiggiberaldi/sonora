package app.sonora.android

import android.util.Log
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
import java.util.concurrent.ConcurrentHashMap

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
    val bitrate: Int = 128
)

object SonoraExtractor {

    private const val TAG = "SonoraExtractor"
    private const val SEARCH_TTL_MS = 5 * 60 * 1000L
    private const val DISCOVER_TTL_MS = 30 * 60 * 1000L
    private const val STREAM_TTL_MS = 2 * 60 * 60 * 1000L

    @Volatile
    private var initialized = false

    val downloader: NewPipeDownloader = NewPipeDownloader()

    private val searchCache = ConcurrentHashMap<String, Pair<Long, List<TrackItem>>>()
    private val discoverCache = ConcurrentHashMap<String, Pair<Long, List<TrackItem>>>()
    private val relatedCache = ConcurrentHashMap<String, Pair<Long, List<TrackItem>>>()
    private val streamCache = ConcurrentHashMap<String, ResolvedStream>()
    private val soundcloudUrlMap = ConcurrentHashMap<String, String>()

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

        searchCache[key] = now to results
        return false to results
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

    fun resolveAudioStream(source: String, id: String, forceRefresh: Boolean = false): ResolvedStream {
        ensureInitialized()
        val src = source.lowercase()
        val cacheKey = "$src:$id"
        val now = System.currentTimeMillis()

        if (!forceRefresh) {
            streamCache[cacheKey]?.let { cached ->
                if (cached.expiresAtMs > now) return cached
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

        val info = StreamInfo.getInfo(service, watchUrl)
        val best = pickBestAudio(info.audioStreams)
            ?: throw IllegalStateException("No se encontró un flujo de audio reproducible.")

        val streamUrl = best.content
        val mime = best.format?.mimeType ?: "audio/mp4"
        val ext = best.format?.suffix ?: "m4a"
        val abr = if (best.averageBitrate > 0) best.averageBitrate else 128
        val resolved = ResolvedStream(streamUrl, mime, now + STREAM_TTL_MS, ext, abr)
        streamCache[cacheKey] = resolved
        return resolved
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
        streamCache.remove("${source.lowercase()}:$id")
    }

    private fun pickBestAudio(streams: List<AudioStream>): AudioStream? {
        val candidates = streams.filter { it.isUrl && !it.content.isNullOrBlank() }
        if (candidates.isEmpty()) return null

        val progressive = candidates.filter { it.deliveryMethod == DeliveryMethod.PROGRESSIVE_HTTP }
        val pool = progressive.ifEmpty { candidates }

        return pool.maxByOrNull { stream ->
            var score = stream.averageBitrate.coerceAtLeast(0)
            score += when (stream.format) {
                MediaFormat.M4A -> 400
                MediaFormat.MP3 -> 300
                MediaFormat.WEBMA, MediaFormat.WEBMA_OPUS -> 150
                else -> 0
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
