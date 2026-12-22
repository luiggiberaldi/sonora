package app.sonora.android

import okhttp3.Request
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ExtractorLiveTest {

    @Test
    fun deterministicFullSuite() {
        val port = 18787
        val base = "http://127.0.0.1:$port"
        val srv = LocalSonoraServer(null, port)
        srv.start(15_000, false)
        try {
            val client = SonoraExtractor.downloader.streamClient

            fun getJson(path: String): JSONObject {
                val req = Request.Builder().url(base + path).build()
                client.newCall(req).execute().use { r ->
                    val text = r.body?.string().orEmpty()
                    assertEquals("HTTP 200 expected for $path (body=$text)", 200, r.code)
                    return JSONObject(text)
                }
            }

            // 1. Health
            val health = getJson("/api/health")
            assertTrue("health ok", health.getBoolean("ok"))
            println("PASS health: ${health.getString("version")}")

            // 2. Discover Global & Latin
            val discWeek = getJson("/api/discover?time=week&limit=10").getJSONArray("results")
            assertTrue("discover week >= 5", discWeek.length() >= 5)
            val topId = discWeek.getJSONObject(0).getString("id")
            println("PASS discover week: ${discWeek.length()} tracks | #1=${discWeek.getJSONObject(0).getString("title")}")

            val discLatin = getJson("/api/discover?time=week&genre=Latin&limit=10").getJSONArray("results")
            assertTrue("discover Latin >= 5", discLatin.length() >= 5)
            println("PASS discover Latin: ${discLatin.length()} tracks")

            // 3. Search YouTube ("quit quietly" & "linkin park numb")
            val searchQQ = getJson("/api/search?source=youtube&q=quit+quietly&limit=5").getJSONArray("results")
            assertTrue("search quit quietly >= 3", searchQQ.length() >= 3)
            val qqId = searchQQ.getJSONObject(0).getString("id")
            println("PASS search 'quit quietly': ${searchQQ.length()} tracks | #1=${searchQQ.getJSONObject(0).getString("title")}")

            val searchLP = getJson("/api/search?source=youtube&q=linkin+park+numb&limit=3").getJSONArray("results")
            assertTrue("search linkin park >= 2", searchLP.length() >= 2)
            val lpId = searchLP.getJSONObject(0).getString("id")
            println("PASS search 'linkin park numb': ${searchLP.length()} tracks")

            // 4. Related & Audio-Info
            val related = getJson("/api/related?source=youtube&id=$lpId&limit=5").getJSONArray("results")
            assertTrue("related >= 1", related.length() >= 1)
            println("PASS related: ${related.length()} tracks")

            val audioInfo = getJson("/api/audio-info?source=youtube&id=$lpId")
            assertTrue("audio-info ok", audioInfo.getBoolean("ok"))
            println("PASS audio-info: ${audioInfo.getJSONObject("audio")}")

            // 5. Stream HEAD + Range (start & seek) + Download across 3 distinct tracks
            for ((label, trackId) in listOf("Top#1" to topId, "QuitQuietly#1" to qqId, "LinkinPark#1" to lpId)) {
                val streamUrl = "$base/api/stream?source=youtube&id=$trackId&prefer=opus"

                // HEAD
                client.newCall(Request.Builder().url(streamUrl).head().build()).execute().use { r ->
                    assertEquals("HEAD 200 ($label)", 200, r.code)
                    assertEquals("Accept-Ranges bytes ($label)", "bytes", r.header("Accept-Ranges"))
                }

                // Range 0..65535 (initial play)
                client.newCall(Request.Builder().url(streamUrl).header("Range", "bytes=0-65535").build()).execute().use { r ->
                    assertEquals("Range start 206 ($label)", 206, r.code)
                    val bytes = r.body?.bytes() ?: ByteArray(0)
                    assertEquals("Range start 65536B ($label)", 65536, bytes.size)
                }

                // Range 65536..131071 (seek)
                client.newCall(Request.Builder().url(streamUrl).header("Range", "bytes=65536-131071").build()).execute().use { r ->
                    assertEquals("Range seek 206 ($label)", 206, r.code)
                    val bytes = r.body?.bytes() ?: ByteArray(0)
                    assertEquals("Range seek 65536B ($label)", 65536, bytes.size)
                }

                // Full GET (offline download)
                client.newCall(Request.Builder().url(streamUrl).build()).execute().use { r ->
                    assertEquals("Full GET 200 ($label)", 200, r.code)
                    val stream = r.body!!.byteStream()
                    var total = 0
                    val buf = ByteArray(16384)
                    while (total < 131072) {
                        val n = stream.read(buf)
                        if (n <= 0) break
                        total += n
                    }
                    assertTrue("Download >= 128KB ($label, got $total)", total >= 131072)
                }
                println("PASS stream HEAD + Range(play+seek) + Download: $label ($trackId)")
            }
        } finally {
            srv.stop()
        }
    }
}
