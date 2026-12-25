package app.sonora.android

import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

/**
 * Motor nativo de búsqueda YouTube Music (InnerTube) + autocompletado real de YouTube
 * + carga de álbumes y playlists para el servidor embebido de Android.
 */
object YouTubeMusicSearch {

    private const val YTM_API_BASE = "https://music.youtube.com/youtubei/v1"
    private const val UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36"

    private val JSON_MEDIA = "application/json; charset=utf-8".toMediaType()
    private val TIME_RE = Regex("^\\d{1,2}:\\d{2}(?::\\d{2})?$")
    private val YEAR_RE = Regex("^(?:19|20)\\d{2}$")
    private val THUMB_SIZE_RE = Regex("=w\\d+-h\\d+[^&]*$")
    private val PLAYS_RE = Regex("([\\d.,]+)\\s*([kKmMbB])?")
    private val PLAYS_WORD_RE = Regex("reproduccion|vista|play|view", RegexOption.IGNORE_CASE)

    private val KIND_LABELS = setOf(
        "canción", "cancion", "song",
        "video", "vídeo", "video musical",
        "álbum", "album", "sencillo", "single", "ep",
        "playlist", "lista de reproducción", "lista", "playlist de la comunidad",
        "artista", "artist", "episodio", "podcast", "perfil"
    )

    val FILTERS: Map<String, String?> = mapOf(
        "all" to null,
        "songs" to "EgWKAQIIAWoMEAMQBBAJEAoQBRAV",
        "videos" to "EgWKAQIQAWoMEAMQBBAJEAoQBRAV",
        "albums" to "EgWKAQIYAWoMEAMQBBAJEAoQBRAV",
        "playlists" to "EgeKAQQoAEABagwQAxAEEAkQChAFEBU="
    )

    private val http = OkHttpClient.Builder()
        .connectTimeout(7, TimeUnit.SECONDS)
        .readTimeout(9, TimeUnit.SECONDS)
        .build()

    private val suggestCache = ConcurrentHashMap<String, Pair<Long, List<String>>>()
    private val searchCache = ConcurrentHashMap<String, Pair<Long, JSONObject>>()
    private val collectionCache = ConcurrentHashMap<String, Pair<Long, JSONObject>>()

    private const val SUGGEST_TTL_MS = 10 * 60 * 1000L
    private const val SEARCH_TTL_MS = 15 * 60 * 1000L
    private const val COLLECTION_TTL_MS = 15 * 60 * 1000L

    fun suggest(query: String): Pair<Boolean, List<String>> {
        val clean = query.trim().replace(Regex("\\s+"), " ").take(80)
        if (clean.isEmpty()) return false to emptyList()
        val key = clean.lowercase()
        val now = System.currentTimeMillis()
        suggestCache[key]?.let { (ts, items) ->
            if (now - ts < SUGGEST_TTL_MS) return true to items
        }
        val encoded = URLEncoder.encode(clean, "UTF-8")
        val url = "https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&hl=es&q=$encoded"
        val req = Request.Builder().url(url).header("User-Agent", UA).get().build()
        val out = mutableListOf<String>()
        val seen = HashSet<String>()
        http.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) return false to emptyList()
            val body = resp.body?.string().orEmpty()
            val arr = JSONArray(body)
            val list = arr.optJSONArray(1) ?: return false to emptyList()
            for (i in 0 until list.length()) {
                val text = list.optString(i).trim()
                if (text.isNotEmpty() && seen.add(text.lowercase())) {
                    out.add(text)
                    if (out.size >= 8) break
                }
            }
        }
        if (out.isNotEmpty()) {
            if (suggestCache.size > 250) suggestCache.clear()
            suggestCache[key] = System.currentTimeMillis() to out
        }
        return false to out
    }

    fun search(query: String, filter: String, limit: Int, continuation: String): Pair<Boolean, JSONObject> {
        val cleanQuery = query.trim().replace(Regex("\\s+"), " ").take(120)
        val filt = if (FILTERS.containsKey(filter.lowercase())) filter.lowercase() else "all"
        val count = limit.coerceIn(1, 30)
        val cont = continuation.trim().take(400)
        val cacheKey = "${cleanQuery.lowercase()}|$filt|$count|$cont"
        val now = System.currentTimeMillis()
        searchCache[cacheKey]?.let { (ts, payload) ->
            if (now - ts < SEARCH_TTL_MS) return true to JSONObject(payload.toString())
        }

        val body = JSONObject()
        if (cont.isNotEmpty()) {
            body.put("continuation", cont)
        } else {
            body.put("query", cleanQuery)
            FILTERS[filt]?.let { body.put("params", it) }
        }
        val data = ytmPost("search", body)

        val tracks = JSONArray()
        val collections = JSONArray()
        val seenTracks = HashSet<String>()
        val seenCols = HashSet<String>()
        var topResult: JSONObject? = null
        var didYouMean = ""
        var nextCont = ""

        val defaultKind = when (filt) {
            "songs" -> "song"
            "videos" -> "video"
            "albums" -> "album"
            "playlists" -> "playlist"
            else -> ""
        }

        fun addParsed(parsed: JSONObject?) {
            if (parsed == null) return
            val t = parsed.optString("_type")
            if (t == "collection") {
                val cid = parsed.optString("id")
                if (cid.isNotEmpty() && seenCols.add(cid) && collections.length() < count) {
                    val copy = JSONObject(parsed.toString()).apply { remove("_type") }
                    collections.put(copy)
                }
            } else if (t == "track") {
                val tid = parsed.optString("id")
                if (tid.isNotEmpty() && seenTracks.add(tid) && tracks.length() < count) {
                    val copy = JSONObject(parsed.toString()).apply { remove("_type") }
                    tracks.put(copy)
                }
            }
        }

        if (cont.isNotEmpty()) {
            val shelf = data.optJSONObject("continuationContents")?.optJSONObject("musicShelfContinuation")
            val contents = shelf?.optJSONArray("contents")
            if (contents != null) {
                for (i in 0 until contents.length()) {
                    val li = contents.optJSONObject(i)?.optJSONObject("musicResponsiveListItemRenderer") ?: continue
                    addParsed(parseListItem(li, defaultKind = defaultKind))
                }
            }
            nextCont = extractContinuation(shelf?.optJSONArray("continuations"))
        } else {
            val tabs = data.optJSONObject("contents")
                ?.optJSONObject("tabbedSearchResultsRenderer")
                ?.optJSONArray("tabs")
            val shelves = tabs?.optJSONObject(0)
                ?.optJSONObject("tabRenderer")
                ?.optJSONObject("content")
                ?.optJSONObject("sectionListRenderer")
                ?.optJSONArray("contents")

            if (shelves != null) {
                for (i in 0 until shelves.length()) {
                    val shelf = shelves.optJSONObject(i) ?: continue
                    val itemSec = shelf.optJSONObject("itemSectionRenderer")
                    if (itemSec != null) {
                        val icList = itemSec.optJSONArray("contents") ?: continue
                        for (j in 0 until icList.length()) {
                            val ic = icList.optJSONObject(j) ?: continue
                            if (didYouMean.isEmpty()) {
                                ic.optJSONObject("showingResultsForRenderer")?.let {
                                    didYouMean = runsText(it.optJSONObject("correctedQuery"))
                                }
                                if (didYouMean.isEmpty()) {
                                    ic.optJSONObject("didYouMeanRenderer")?.let {
                                        didYouMean = runsText(it.optJSONObject("correctedQuery"))
                                    }
                                }
                            }
                            ic.optJSONObject("musicResponsiveListItemRenderer")?.let { li ->
                                addParsed(parseListItem(li, defaultKind = defaultKind))
                            }
                        }
                        continue
                    }

                    val card = shelf.optJSONObject("musicCardShelfRenderer")
                    if (card != null) {
                        val (top, extras) = parseCardShelf(card)
                        if (top != null && topResult == null) {
                            topResult = JSONObject(top.toString())
                        }
                        addParsed(top)
                        for (ex in extras) addParsed(ex)
                        continue
                    }

                    val ms = shelf.optJSONObject("musicShelfRenderer")
                    if (ms != null) {
                        val shelfTitle = runsText(ms.optJSONObject("title")).lowercase()
                        val shelfKind = if (defaultKind.isNotEmpty()) defaultKind else when {
                            shelfTitle.contains("cancion") || shelfTitle.contains("song") -> "song"
                            shelfTitle.contains("video") || shelfTitle.contains("vídeo") -> "video"
                            shelfTitle.contains("álbum") || shelfTitle.contains("album") -> "album"
                            shelfTitle.contains("playlist") || shelfTitle.contains("lista") -> "playlist"
                            else -> ""
                        }
                        val contents = ms.optJSONArray("contents")
                        if (contents != null) {
                            for (j in 0 until contents.length()) {
                                val li = contents.optJSONObject(j)?.optJSONObject("musicResponsiveListItemRenderer") ?: continue
                                addParsed(parseListItem(li, defaultKind = shelfKind))
                            }
                        }
                        if (nextCont.isEmpty()) {
                            nextCont = extractContinuation(ms.optJSONArray("continuations"))
                        }
                    }
                }
            }
        }

        if (didYouMean.equals(cleanQuery, ignoreCase = true)) didYouMean = ""

        val result = JSONObject().apply {
            put("results", tracks)
            put("collections", collections)
            put("topResult", topResult ?: JSONObject.NULL)
            put("didYouMean", didYouMean)
            put("continuation", nextCont)
            put("engine", "ytmusic")
        }
        if (searchCache.size > 150) searchCache.clear()
        searchCache[cacheKey] = System.currentTimeMillis() to result
        return false to JSONObject(result.toString())
    }

    fun browseCollection(collectionId: String): Pair<Boolean, JSONObject> {
        val cid = collectionId.trim().take(120)
        if (cid.isEmpty()) throw IllegalArgumentException("Falta el identificador de álbum o playlist.")
        val browseId = if (cid.startsWith("MPREb_") || cid.startsWith("VL") || cid.startsWith("UC")) cid else "VL$cid"
        val now = System.currentTimeMillis()
        collectionCache[browseId]?.let { (ts, data) ->
            if (now - ts < COLLECTION_TTL_MS) return true to JSONObject(data.toString())
        }

        val data = ytmPost("browse", JSONObject().put("browseId", browseId))
        val tw = data.optJSONObject("contents")?.optJSONObject("twoColumnBrowseResultsRenderer")

        var header: JSONObject? = null
        val tabs = tw?.optJSONArray("tabs")
        val firstTabContents = tabs?.optJSONObject(0)
            ?.optJSONObject("tabRenderer")
            ?.optJSONObject("content")
            ?.optJSONObject("sectionListRenderer")
            ?.optJSONArray("contents")
        if (firstTabContents != null) {
            for (i in 0 until firstTabContents.length()) {
                val h = firstTabContents.optJSONObject(i)?.optJSONObject("musicResponsiveHeaderRenderer")
                if (h != null) {
                    header = h
                    break
                }
            }
        }
        if (header == null) {
            val hdr = data.optJSONObject("header")
            header = hdr?.optJSONObject("musicDetailHeaderRenderer")
                ?: hdr?.optJSONObject("musicImmersiveHeaderRenderer")
        }

        val title = runsText(header?.optJSONObject("title")).ifEmpty { "Colección" }
        val subParts = splitMetaParts(header?.optJSONObject("subtitle")?.optJSONArray("runs"))
        val strapline = runsText(header?.optJSONObject("straplineTextOne"))
        val secondSub = runsText(header?.optJSONObject("secondSubtitle"))
        val thumbs = header?.optJSONObject("thumbnail")
            ?.optJSONObject("musicThumbnailRenderer")
            ?.optJSONObject("thumbnail")
            ?.optJSONArray("thumbnails")
        val artwork = bestThumbnail(thumbs, "")
        val year = subParts.firstOrNull { YEAR_RE.matches(it) }.orEmpty()
        val artist = strapline.ifEmpty {
            subParts.firstOrNull { it.lowercase() !in KIND_LABELS && !YEAR_RE.matches(it) }.orEmpty()
        }
        val kind = if (browseId.startsWith("MPREb_")) "album" else "playlist"

        val tracks = JSONArray()
        val seen = HashSet<String>()
        val secContents = tw?.optJSONObject("secondaryContents")
            ?.optJSONObject("sectionListRenderer")
            ?.optJSONArray("contents")
            ?: data.optJSONObject("contents")
                ?.optJSONObject("singleColumnBrowseResultsRenderer")
                ?.optJSONArray("tabs")
                ?.optJSONObject(0)
                ?.optJSONObject("tabRenderer")
                ?.optJSONObject("content")
                ?.optJSONObject("sectionListRenderer")
                ?.optJSONArray("contents")

        if (secContents != null) {
            for (i in 0 until secContents.length()) {
                val block = secContents.optJSONObject(i) ?: continue
                val shelf = block.optJSONObject("musicShelfRenderer")
                    ?: block.optJSONObject("musicPlaylistShelfRenderer")
                    ?: continue
                val items = shelf.optJSONArray("contents") ?: continue
                for (j in 0 until items.length()) {
                    val li = items.optJSONObject(j)?.optJSONObject("musicResponsiveListItemRenderer") ?: continue
                    val parsed = parseListItem(
                        li,
                        defaultKind = "song",
                        fallbackArtist = artist,
                        fallbackAlbum = if (kind == "album") title else "",
                        fallbackArtwork = artwork
                    ) ?: continue
                    if (parsed.optString("_type") == "track") {
                        val tid = parsed.optString("id")
                        if (tid.isNotEmpty() && seen.add(tid)) {
                            parsed.remove("_type")
                            tracks.put(parsed)
                            if (tracks.length() >= 60) break
                        }
                    }
                }
            }
        }

        val out = JSONObject().apply {
            put("id", browseId)
            put("kind", kind)
            put("title", title)
            put("artist", artist)
            put("year", year)
            put("subtitle", secondSub.ifEmpty { subParts.joinToString(" · ") })
            put("artwork", artwork)
            put("tracks", tracks)
        }
        if (collectionCache.size > 60) collectionCache.clear()
        collectionCache[browseId] = System.currentTimeMillis() to out
        return false to JSONObject(out.toString())
    }

    private val artistCache = ConcurrentHashMap<String, Pair<Long, JSONObject>>()
    private val singleEpRegex = Regex("\\b(sencillo|single|ep)\\b", RegexOption.IGNORE_CASE)

    private val nonMusicNoiseRegex = Regex(
        "\\b(how\\s+to\\s+play|guitar\\s+lesson|piano\\s+lesson|drum\\s+lesson|bass\\s+lesson|" +
            "tutorial|lecci[oó]n|guitar\\s+cover|drum\\s+cover|bass\\s+cover|piano\\s+cover|" +
            "vocal\\s+cover|fingerstyle\\s+cover|karaoke|reaction|reacci[oó]n|tribute\\s+band|" +
            "tributo|backing\\s+track|playthrough|guitar\\s+tabs?|chords?\\s+lesson|acordes|c[oó]mo\\s+tocar)\\b",
        RegexOption.IGNORE_CASE
    )

    private fun normArtistToken(text: String): String {
        val decomposed = java.text.Normalizer.normalize(text, java.text.Normalizer.Form.NFD)
        val noAccents = decomposed.replace(Regex("\\p{InCombiningDiacriticalMarks}+"), "")
        return noAccents
            .replace(Regex("\\s*[-–—]\\s*topic$", RegexOption.IGNORE_CASE), "")
            .replace(Regex("\\s*(?:vevo|official|oficial)$", RegexOption.IGNORE_CASE), "")
            .lowercase()
            .replace(Regex("[^a-z0-9\\s&+]+"), " ")
            .replace(Regex("\\s+"), " ")
            .trim()
    }

    fun browseArtist(artistName: String): Pair<Boolean, JSONObject> {
        val clean = artistName.replace(Regex("\\s*-\\s*Topic$", RegexOption.IGNORE_CASE), "").trim().take(120)
        if (clean.isEmpty()) throw IllegalArgumentException("Falta el nombre del artista.")
        val key = clean.lowercase()
        val now = System.currentTimeMillis()
        artistCache[key]?.let { (ts, data) ->
            if (now - ts < COLLECTION_TTL_MS) return true to JSONObject(data.toString())
        }

        val needle = normArtistToken(clean)
        val needleRegex = if (needle.isNotEmpty()) Regex("(?:^|\\s)${Regex.escape(needle)}(?:\\s|$)") else null
        val targetHasNoise = nonMusicNoiseRegex.containsMatchIn(clean)

        fun matchScore(obj: JSONObject): Int {
            val hay = "${obj.optString("title")} ${obj.optString("artist")}"
            if (!targetHasNoise && nonMusicNoiseRegex.containsMatchIn(hay)) return -1
            val a = normArtistToken(obj.optString("artist").ifEmpty { obj.optString("subtitle") })
            if (a.isEmpty() || needle.isEmpty()) return 0
            if (a == needle) return 3
            if (needleRegex != null && needleRegex.containsMatchIn(a)) return 2
            if (needle.length >= 5 && a.contains(needle)) return 2
            return 0
        }

        val songsResp = try { search(clean, "songs", 24, "").second } catch (_: Exception) { JSONObject() }
        val albumsResp = try { search(clean, "albums", 24, "").second } catch (_: Exception) { JSONObject() }

        val rawSongs = mutableListOf<JSONObject>()
        val sArr = songsResp.optJSONArray("results")
        if (sArr != null) {
            for (i in 0 until sArr.length()) {
                val it = sArr.optJSONObject(i) ?: continue
                if (it.optString("id").isNotEmpty()) rawSongs.add(it)
            }
        }
        val strictSongs = rawSongs.filter { matchScore(it) >= 2 }
        val poolSongs = (if (strictSongs.isNotEmpty()) strictSongs else rawSongs.filter { matchScore(it) >= 0 })
            .sortedByDescending { matchScore(it) }

        val songsOut = JSONArray()
        val seenSongs = HashSet<String>()
        for (it in poolSongs) {
            val tid = it.optString("id")
            if (tid.isNotEmpty() && seenSongs.add(tid)) {
                songsOut.put(it)
                if (songsOut.length() >= 18) break
            }
        }

        val rawCols = mutableListOf<JSONObject>()
        val cArr = albumsResp.optJSONArray("collections")
        if (cArr != null) {
            for (i in 0 until cArr.length()) {
                val it = cArr.optJSONObject(i) ?: continue
                if (it.optString("id").isNotEmpty()) rawCols.add(it)
            }
        }
        val strictCols = rawCols.filter { matchScore(it) >= 2 }
        val poolCols = (if (strictCols.isNotEmpty()) strictCols else rawCols.filter { matchScore(it) >= 0 })
            .sortedByDescending { matchScore(it) }

        val albumsOut = JSONArray()
        val singlesOut = JSONArray()
        val seenCols = HashSet<String>()
        for (c in poolCols) {
            val cid = c.optString("id")
            if (cid.isEmpty() || !seenCols.add(cid)) continue
            val sub = c.optString("subtitle")
            if (singleEpRegex.containsMatchIn(sub)) {
                if (singlesOut.length() < 16) singlesOut.put(c)
            } else {
                if (albumsOut.length() < 18) albumsOut.put(c)
            }
        }

        var artwork = ""
        val pools = listOf(albumsOut, songsOut, singlesOut)
        outer@ for (arr in pools) {
            for (i in 0 until arr.length()) {
                val art = arr.optJSONObject(i)?.optString("artwork").orEmpty().trim()
                if (art.isNotEmpty()) {
                    artwork = art
                    break@outer
                }
            }
        }

        val out = JSONObject().apply {
            put("ok", true)
            put("name", clean)
            put("artwork", artwork)
            put("songs", songsOut)
            put("albums", albumsOut)
            put("singles", singlesOut)
        }
        if (artistCache.size > 60) artistCache.clear()
        artistCache[key] = System.currentTimeMillis() to out
        return false to JSONObject(out.toString())
    }

    private fun ytmPost(endpoint: String, body: JSONObject): JSONObject {
        val ctx = JSONObject().put(
            "client",
            JSONObject()
                .put("clientName", "WEB_REMIX")
                .put("clientVersion", "1.20250310.01.00")
                .put("hl", "es")
                .put("gl", "US")
        )
        body.put("context", ctx)
        val req = Request.Builder()
            .url("$YTM_API_BASE/$endpoint?prettyPrint=false")
            .header("User-Agent", UA)
            .header("Origin", "https://music.youtube.com")
            .header("Referer", "https://music.youtube.com/")
            .header("Accept-Language", "es-ES,es;q=0.9,en;q=0.8")
            .post(body.toString().toRequestBody(JSON_MEDIA))
            .build()
        http.newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) throw RuntimeException("InnerTube HTTP ${resp.code}")
            return JSONObject(resp.body?.string().orEmpty())
        }
    }

    private fun runsText(obj: JSONObject?): String {
        if (obj == null) return ""
        val simple = obj.optString("simpleText")
        if (simple.isNotEmpty()) return simple.trim()
        val runs = obj.optJSONArray("runs") ?: return ""
        val sb = StringBuilder()
        for (i in 0 until runs.length()) {
            sb.append(runs.optJSONObject(i)?.optString("text").orEmpty())
        }
        return sb.toString().trim()
    }

    private fun splitMetaParts(runs: JSONArray?): List<String> {
        if (runs == null) return emptyList()
        val parts = mutableListOf<String>()
        val buf = StringBuilder()
        for (i in 0 until runs.length()) {
            val txt = runs.optJSONObject(i)?.optString("text").orEmpty()
            if (txt.trim() in setOf("•", "·", "|")) {
                val j = buf.toString().trim()
                if (j.isNotEmpty()) parts.add(j)
                buf.setLength(0)
            } else {
                buf.append(txt)
            }
        }
        val j = buf.toString().trim()
        if (j.isNotEmpty()) parts.add(j)
        return parts
    }

    private fun parseDuration(text: String): Int {
        val s = text.trim()
        if (!TIME_RE.matches(s)) return 0
        val parts = s.split(":").mapNotNull { it.toIntOrNull() }
        return when (parts.size) {
            2 -> parts[0] * 60 + parts[1]
            3 -> parts[0] * 3600 + parts[1] * 60 + parts[2]
            else -> 0
        }
    }

    private fun parsePlays(text: String): Long {
        val s = text.replace("\u00A0", " ").trim()
        if (s.isEmpty() || !PLAYS_WORD_RE.containsMatchIn(s)) return 0L
        val m = PLAYS_RE.find(s) ?: return 0L
        var numRaw = m.groupValues[1]
        val suffix = m.groupValues[2].uppercase()
        if (numRaw.contains(",") && numRaw.contains(".")) {
            numRaw = numRaw.replace(".", "").replace(",", ".")
        } else if (numRaw.contains(",")) {
            numRaw = if (suffix.isNotEmpty() || numRaw.substringAfterLast(",").length <= 2) {
                numRaw.replace(",", ".")
            } else {
                numRaw.replace(",", "")
            }
        }
        val valNum = numRaw.toDoubleOrNull() ?: return 0L
        val mult = when (suffix) {
            "K" -> 1_000.0
            "M" -> 1_000_000.0
            "B" -> 1_000_000_000.0
            else -> 1.0
        }
        return (valNum * mult).toLong()
    }

    private fun bestThumbnail(thumbs: JSONArray?, videoId: String): String {
        var bestUrl = ""
        var bestW = -1
        if (thumbs != null) {
            for (i in 0 until thumbs.length()) {
                val t = thumbs.optJSONObject(i) ?: continue
                val u = t.optString("url").trim()
                if (u.isEmpty()) continue
                val w = t.optInt("width", 0)
                if (w >= bestW) {
                    bestW = w
                    bestUrl = u
                }
            }
        }
        if (bestUrl.isNotEmpty()) {
            if (bestUrl.startsWith("//")) bestUrl = "https:$bestUrl"
            if (bestUrl.contains("googleusercontent.com") && THUMB_SIZE_RE.containsMatchIn(bestUrl)) {
                bestUrl = THUMB_SIZE_RE.replace(bestUrl, "=w544-h544-l90-rj")
            }
            return bestUrl
        }
        return if (videoId.isNotEmpty()) "https://i.ytimg.com/vi/$videoId/hqdefault.jpg" else ""
    }

    private fun extractContinuation(arr: JSONArray?): String {
        if (arr == null) return ""
        for (i in 0 until arr.length()) {
            val tok = arr.optJSONObject(i)
                ?.optJSONObject("nextContinuationData")
                ?.optString("continuation")
                .orEmpty()
            if (tok.isNotEmpty()) return tok
        }
        return ""
    }

    private fun extractVideoId(item: JSONObject): String {
        val pid = item.optJSONObject("playlistItemData")?.optString("videoId").orEmpty()
        if (pid.isNotEmpty()) return pid
        val overlayVid = item.optJSONObject("overlay")
            ?.optJSONObject("musicItemThumbnailOverlayRenderer")
            ?.optJSONObject("content")
            ?.optJSONObject("musicPlayButtonRenderer")
            ?.optJSONObject("playNavigationEndpoint")
            ?.optJSONObject("watchEndpoint")
            ?.optString("videoId")
            .orEmpty()
        if (overlayVid.isNotEmpty()) return overlayVid
        val cols = item.optJSONArray("flexColumns") ?: return ""
        for (i in 0 until cols.length()) {
            val runs = cols.optJSONObject(i)
                ?.optJSONObject("musicResponsiveListItemFlexColumnRenderer")
                ?.optJSONObject("text")
                ?.optJSONArray("runs") ?: continue
            for (j in 0 until runs.length()) {
                val vid = runs.optJSONObject(j)
                    ?.optJSONObject("navigationEndpoint")
                    ?.optJSONObject("watchEndpoint")
                    ?.optString("videoId")
                    .orEmpty()
                if (vid.isNotEmpty()) return vid
            }
        }
        return ""
    }

    private fun extractBrowseAndPlaylist(item: JSONObject): Pair<String, String> {
        val nav = item.optJSONObject("navigationEndpoint")
        var browseId = nav?.optJSONObject("browseEndpoint")?.optString("browseId").orEmpty()
        var playlistId = nav?.optJSONObject("watchPlaylistEndpoint")?.optString("playlistId").orEmpty()
        if (playlistId.isEmpty()) {
            val playEp = item.optJSONObject("overlay")
                ?.optJSONObject("musicItemThumbnailOverlayRenderer")
                ?.optJSONObject("content")
                ?.optJSONObject("musicPlayButtonRenderer")
                ?.optJSONObject("playNavigationEndpoint")
            playlistId = playEp?.optJSONObject("watchPlaylistEndpoint")?.optString("playlistId").orEmpty()
                .ifEmpty { playEp?.optJSONObject("watchEndpoint")?.optString("playlistId").orEmpty() }
        }
        if (browseId.isEmpty()) {
            val cols = item.optJSONArray("flexColumns")
            if (cols != null) {
                outer@ for (i in 0 until cols.length()) {
                    val runs = cols.optJSONObject(i)
                        ?.optJSONObject("musicResponsiveListItemFlexColumnRenderer")
                        ?.optJSONObject("text")
                        ?.optJSONArray("runs") ?: continue
                    for (j in 0 until runs.length()) {
                        val bid = runs.optJSONObject(j)
                            ?.optJSONObject("navigationEndpoint")
                            ?.optJSONObject("browseEndpoint")
                            ?.optString("browseId")
                            .orEmpty()
                        if (bid.startsWith("MPREb_") || bid.startsWith("VL")) {
                            browseId = bid
                            break@outer
                        }
                    }
                }
            }
        }
        return browseId to playlistId
    }

    private fun parseListItem(
        renderer: JSONObject,
        defaultKind: String = "",
        fallbackArtist: String = "",
        fallbackAlbum: String = "",
        fallbackArtwork: String = ""
    ): JSONObject? {
        val cols = renderer.optJSONArray("flexColumns") ?: return null
        if (cols.length() == 0) return null
        val title = runsText(
            cols.optJSONObject(0)
                ?.optJSONObject("musicResponsiveListItemFlexColumnRenderer")
                ?.optJSONObject("text")
        )
        if (title.isEmpty()) return null

        val metaRuns = if (cols.length() > 1) {
            cols.optJSONObject(1)
                ?.optJSONObject("musicResponsiveListItemFlexColumnRenderer")
                ?.optJSONObject("text")
                ?.optJSONArray("runs")
        } else null
        val metaParts = splitMetaParts(metaRuns)
        val extraText = if (cols.length() > 2) {
            runsText(
                cols.optJSONObject(2)
                    ?.optJSONObject("musicResponsiveListItemFlexColumnRenderer")
                    ?.optJSONObject("text")
            )
        } else ""

        var fixedDuration = 0
        val fixedCols = renderer.optJSONArray("fixedColumns")
        if (fixedCols != null) {
            for (i in 0 until fixedCols.length()) {
                val ft = runsText(
                    fixedCols.optJSONObject(i)
                        ?.optJSONObject("musicResponsiveListItemFixedColumnRenderer")
                        ?.optJSONObject("text")
                )
                val d = parseDuration(ft)
                if (d > 0) {
                    fixedDuration = d
                    break
                }
            }
        }

        val thumbs = renderer.optJSONObject("thumbnail")
            ?.optJSONObject("musicThumbnailRenderer")
            ?.optJSONObject("thumbnail")
            ?.optJSONArray("thumbnails")

        val videoId = extractVideoId(renderer)
        val (browseId, playlistId) = extractBrowseAndPlaylist(renderer)
        val firstLow = metaParts.firstOrNull()?.lowercase().orEmpty()

        val isAlbum = defaultKind == "album" ||
            browseId.startsWith("MPREb_") ||
            firstLow in setOf("álbum", "album", "sencillo", "single", "ep")
        val isPlaylist = defaultKind == "playlist" ||
            browseId.startsWith("VL") ||
            firstLow in setOf("playlist", "lista de reproducción", "lista", "playlist de la comunidad")

        if ((isAlbum || isPlaylist) && videoId.isEmpty() && (browseId.isNotEmpty() || playlistId.isNotEmpty())) {
            val colId = browseId.ifEmpty { if (playlistId.startsWith("VL")) playlistId else "VL$playlistId" }
            val year = metaParts.firstOrNull { YEAR_RE.matches(it) }.orEmpty()
            val artist = metaParts.firstOrNull { it.lowercase() !in KIND_LABELS && !YEAR_RE.matches(it) }.orEmpty()
            return JSONObject().apply {
                put("_type", "collection")
                put("id", colId)
                put("browseId", browseId.ifEmpty { colId })
                put("playlistId", playlistId)
                put("kind", if (isAlbum) "album" else "playlist")
                put("title", title)
                put("artist", artist)
                put("year", year)
                put("subtitle", if (metaParts.isNotEmpty()) metaParts.joinToString(" · ") else if (isAlbum) "Álbum" else "Playlist")
                put("artwork", bestThumbnail(thumbs, "").ifEmpty { fallbackArtwork })
            }
        }

        if (videoId.isEmpty()) return null

        var duration = fixedDuration
        var playCount = parsePlays(extraText)
        var kind = if (defaultKind == "song" || defaultKind == "video") defaultKind else "song"
        val cleanParts = mutableListOf<String>()
        for (p in metaParts) {
            val pl = p.lowercase()
            if (pl in setOf("video", "vídeo", "video musical")) {
                kind = "video"
                continue
            }
            if (pl in setOf("canción", "cancion", "song")) {
                kind = "song"
                continue
            }
            val d = parseDuration(p)
            if (d > 0) {
                duration = d
                continue
            }
            val plays = parsePlays(p)
            if (plays > 0) {
                if (plays > playCount) playCount = plays
                continue
            }
            if (pl in KIND_LABELS) continue
            cleanParts.add(p)
        }

        val artist = cleanParts.firstOrNull() ?: fallbackArtist.ifEmpty { "Artista desconocido" }
        val album = if (cleanParts.size >= 2 && !YEAR_RE.matches(cleanParts[1])) cleanParts[1] else fallbackAlbum
        val artwork = bestThumbnail(thumbs, videoId).ifEmpty { fallbackArtwork }

        return JSONObject().apply {
            put("_type", "track")
            put("id", videoId)
            put("source", "youtube")
            put("kind", kind)
            put("title", title)
            put("artist", artist)
            put("album", album)
            put("duration", duration)
            put("artwork", artwork)
            put("pageUrl", "https://www.youtube.com/watch?v=$videoId")
            put("playCount", playCount)
            put("genre", "")
        }
    }

    private fun parseCardShelf(renderer: JSONObject): Pair<JSONObject?, List<JSONObject>> {
        val title = runsText(renderer.optJSONObject("title"))
        if (title.isEmpty()) return null to emptyList()
        val metaParts = splitMetaParts(renderer.optJSONObject("subtitle")?.optJSONArray("runs"))
        val thumbs = renderer.optJSONObject("thumbnail")
            ?.optJSONObject("musicThumbnailRenderer")
            ?.optJSONObject("thumbnail")
            ?.optJSONArray("thumbnails")

        var titleNav: JSONObject? = null
        val titleRuns = renderer.optJSONObject("title")?.optJSONArray("runs")
        if (titleRuns != null) {
            for (i in 0 until titleRuns.length()) {
                val nav = titleRuns.optJSONObject(i)?.optJSONObject("navigationEndpoint")
                if (nav != null) {
                    titleNav = nav
                    break
                }
            }
        }
        val onTap = renderer.optJSONObject("onTap")
        var videoId = titleNav?.optJSONObject("watchEndpoint")?.optString("videoId").orEmpty()
            .ifEmpty { onTap?.optJSONObject("watchEndpoint")?.optString("videoId").orEmpty() }
        val browseId = titleNav?.optJSONObject("browseEndpoint")?.optString("browseId").orEmpty()
            .ifEmpty { onTap?.optJSONObject("browseEndpoint")?.optString("browseId").orEmpty() }
        var playlistId = titleNav?.optJSONObject("watchPlaylistEndpoint")?.optString("playlistId").orEmpty()
            .ifEmpty { onTap?.optJSONObject("watchPlaylistEndpoint")?.optString("playlistId").orEmpty() }

        if (videoId.isEmpty() && playlistId.isEmpty()) {
            val buttons = renderer.optJSONArray("buttons")
            if (buttons != null) {
                for (i in 0 until buttons.length()) {
                    val nav = buttons.optJSONObject(i)?.optJSONObject("buttonRenderer")?.optJSONObject("navigationEndpoint")
                        ?: continue
                    val vid = nav.optJSONObject("watchEndpoint")?.optString("videoId").orEmpty()
                    val pid = nav.optJSONObject("watchPlaylistEndpoint")?.optString("playlistId").orEmpty()
                        .ifEmpty { nav.optJSONObject("watchEndpoint")?.optString("playlistId").orEmpty() }
                    if (vid.isNotEmpty()) {
                        videoId = vid
                        break
                    }
                    if (pid.isNotEmpty() && playlistId.isEmpty()) playlistId = pid
                }
            }
        }

        val firstLow = metaParts.firstOrNull()?.lowercase().orEmpty()
        var topItem: JSONObject? = null
        if (videoId.isNotEmpty()) {
            var duration = 0
            var playCount = 0L
            val kind = if (firstLow == "video" || firstLow == "vídeo") "video" else "song"
            val cleanParts = mutableListOf<String>()
            for (p in metaParts) {
                val pl = p.lowercase()
                if (pl in KIND_LABELS) continue
                val d = parseDuration(p)
                if (d > 0) {
                    duration = d
                    continue
                }
                val plays = parsePlays(p)
                if (plays > 0) {
                    if (plays > playCount) playCount = plays
                    continue
                }
                cleanParts.add(p)
            }
            topItem = JSONObject().apply {
                put("_type", "track")
                put("id", videoId)
                put("source", "youtube")
                put("kind", kind)
                put("title", title)
                put("artist", cleanParts.firstOrNull() ?: "YouTube Music")
                put("album", if (cleanParts.size >= 2) cleanParts[1] else "")
                put("duration", duration)
                put("artwork", bestThumbnail(thumbs, videoId))
                put("pageUrl", "https://www.youtube.com/watch?v=$videoId")
                put("playCount", playCount)
                put("genre", "")
            }
        } else if (browseId.startsWith("MPREb_") || browseId.startsWith("VL") || playlistId.isNotEmpty()) {
            val isAlbum = browseId.startsWith("MPREb_") || firstLow in setOf("álbum", "album", "sencillo", "single", "ep")
            val colId = browseId.ifEmpty { if (playlistId.startsWith("VL")) playlistId else "VL$playlistId" }
            val year = metaParts.firstOrNull { YEAR_RE.matches(it) }.orEmpty()
            val artist = metaParts.firstOrNull { it.lowercase() !in KIND_LABELS && !YEAR_RE.matches(it) }.orEmpty()
            topItem = JSONObject().apply {
                put("_type", "collection")
                put("id", colId)
                put("browseId", browseId.ifEmpty { colId })
                put("playlistId", playlistId)
                put("kind", if (isAlbum) "album" else "playlist")
                put("title", title)
                put("artist", artist)
                put("year", year)
                put("subtitle", metaParts.joinToString(" · "))
                put("artwork", bestThumbnail(thumbs, ""))
            }
        }

        val extras = mutableListOf<JSONObject>()
        val contents = renderer.optJSONArray("contents")
        if (contents != null) {
            for (i in 0 until contents.length()) {
                val li = contents.optJSONObject(i)?.optJSONObject("musicResponsiveListItemRenderer") ?: continue
                parseListItem(li)?.let { extras.add(it) }
            }
        }
        return topItem to extras
    }
}
