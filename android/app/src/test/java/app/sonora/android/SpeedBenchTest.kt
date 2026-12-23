package app.sonora.android

import okhttp3.Request
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class SpeedBenchTest {
    @Test
    fun benchmarkLocalServerFullDownload() {
        val port = 18789
        val srv = LocalSonoraServer(null, port)
        srv.start(15_000, false)
        try {
            val (_, items) = SonoraExtractor.search("youtube", "linkin park numb", 1)
            val id = items.first().id
            val client = SonoraExtractor.downloader.streamClient

            // Pre-resuelve la URL para medir la velocidad pura de descarga de /api/stream
            SonoraExtractor.resolveAudioStreams("youtube", id)

            val t0 = System.currentTimeMillis()
            val req = Request.Builder()
                .url("http://127.0.0.1:$port/api/stream?source=youtube&id=$id&prefer=opus")
                .build()
            client.newCall(req).execute().use { r ->
                assertEquals("HTTP 200 expected", 200, r.code)
                val expectedLen = r.header("Content-Length")?.toLongOrNull() ?: -1L
                val bytes = r.body!!.bytes()
                val dt = (System.currentTimeMillis() - t0).coerceAtLeast(1)
                val kbps = bytes.size.toLong() * 1000L / 1024L / dt
                println("LOCAL SERVER FULL DOWNLOAD: ${bytes.size / 1024}KB (expected=${expectedLen / 1024}KB) in ${dt}ms -> $kbps KB/s")
                if (expectedLen > 0) assertEquals("Full file integrity", expectedLen, bytes.size.toLong())
                assertTrue("Speed must be > 500 KB/s (was $kbps KB/s)", kbps > 500)
            }
        } finally {
            srv.stop()
        }
    }

    @Test
    fun benchmarkAuthenticatedVisionOsDownload() {
        val cookiesFile = listOf(File("../../server/cookies.txt"), File("../server/cookies.txt")).firstOrNull { it.isFile }
        if (cookiesFile == null) {
            println("AUTH VISIONOS TEST: skipped (no local server/cookies.txt)")
            return
        }
        val port = 18790
        val srv = LocalSonoraServer(null, port)
        srv.start(15_000, false)
        try {
            val count = SonoraExtractor.downloader.saveCookiesTxt(cookiesFile.readText(Charsets.UTF_8))
            assertTrue("Should load cookies", count > 0)
            SonoraExtractor.clearStreamCache()

            val id = "LYU-8IFcDPw"
            val streams = SonoraExtractor.resolveAudioStreams("youtube", id, forceRefresh = true)
            assertTrue("Should resolve audio streams via authenticated VISIONOS", streams.isNotEmpty())
            assertTrue("Should resolve VISIONOS stream URL", streams.first().url.contains("c=VISIONOS"))
            assertEquals("Should fetch visitorData from sw.js_data", "sw.js_data", SonoraExtractor.lastVisitorSource)

            val client = SonoraExtractor.downloader.streamClient
            val t0 = System.currentTimeMillis()
            val req = Request.Builder()
                .url("http://127.0.0.1:$port/api/stream?source=youtube&id=$id")
                .build()
            client.newCall(req).execute().use { r ->
                assertEquals("HTTP 200 expected", 200, r.code)
                val expectedLen = r.header("Content-Length")?.toLongOrNull() ?: -1L
                val bytes = r.body!!.bytes()
                val dt = (System.currentTimeMillis() - t0).coerceAtLeast(1)
                val kbps = bytes.size.toLong() * 1000L / 1024L / dt
                println("AUTH VISIONOS FULL DOWNLOAD: ${bytes.size / 1024}KB (expected=${expectedLen / 1024}KB) in ${dt}ms -> $kbps KB/s")
                if (expectedLen > 0) assertEquals("Full file integrity", expectedLen, bytes.size.toLong())
                assertTrue("Speed must be > 300 KB/s (was $kbps KB/s)", kbps > 300)
            }
        } finally {
            SonoraExtractor.downloader.clearCookies()
            SonoraExtractor.clearStreamCache()
            srv.stop()
        }
    }

    @Test
    fun testHlsFallbackProducesValidAdtsAac() {
        val cookiesFile = listOf(File("../../server/cookies.txt"), File("../server/cookies.txt")).firstOrNull { it.isFile }
        if (cookiesFile == null) {
            println("HLS FALLBACK TEST: skipped (no local server/cookies.txt)")
            return
        }
        val port = 18791
        val srv = LocalSonoraServer(null, port)
        srv.start(15_000, false)
        try {
            SonoraExtractor.downloader.saveCookiesTxt(cookiesFile.readText(Charsets.UTF_8))
            SonoraExtractor.clearStreamCache()
            val client = SonoraExtractor.downloader.streamClient

            for (vid in listOf("je988Jri_pU", "gJtC-LlXaNE")) {
                val t0 = System.currentTimeMillis()
                val req = Request.Builder()
                    .url("http://127.0.0.1:$port/api/stream?source=youtube&id=$vid&forceHls=1")
                    .build()
                client.newCall(req).execute().use { r ->
                    assertEquals("HLS HTTP 200 expected for $vid", 200, r.code)
                    val ct = r.header("Content-Type").orEmpty()
                    assertTrue("Expected audio/aac for $vid, got $ct", ct.contains("audio/aac"))
                    val stream = r.body!!.byteStream()
                    val buf = ByteArray(16 * 1024)
                    var total = 0
                    var firstTwo = ByteArray(2)
                    while (total < 131072) { // >= 128 KB (~8 segundos de audio AAC 128 kbps)
                        val n = stream.read(buf)
                        if (n <= 0) break
                        if (total == 0 && n >= 2) {
                            firstTwo[0] = buf[0]
                            firstTwo[1] = buf[1]
                        }
                        total += n
                    }
                    val dt = (System.currentTimeMillis() - t0).coerceAtLeast(1)
                    val b0 = firstTwo[0].toInt() and 0xFF
                    val b1 = firstTwo[1].toInt() and 0xFF
                    println("HLS FALLBACK [$vid]: ${total / 1024}KB in ${dt}ms, magic=%02x%02x".format(b0, b1))
                    assertEquals("ADTS sync byte 0 must be 0xFF", 0xFF, b0)
                    assertEquals("ADTS sync nibble 1 must be 0xF0", 0xF0, b1 and 0xF0)
                    assertTrue("HLS must deliver >= 96KB (>5s audio), got $total", total >= 96 * 1024)
                }
            }
        } finally {
            SonoraExtractor.downloader.clearCookies()
            SonoraExtractor.clearStreamCache()
            srv.stop()
        }
    }

    @Test
    fun stressTest15RandomTracksPlayback() {
        val cookiesFile = listOf(File("../../server/cookies.txt"), File("../server/cookies.txt")).firstOrNull { it.isFile }
        if (cookiesFile == null) {
            println("STRESS 15 TRACKS TEST: skipped (no local server/cookies.txt)")
            return
        }
        val port = 18792
        val srv = LocalSonoraServer(null, port)
        srv.start(15_000, false)
        try {
            SonoraExtractor.downloader.saveCookiesTxt(cookiesFile.readText(Charsets.UTF_8))
            SonoraExtractor.clearStreamCache()

            // Reunimos 15 canciones variadas reales: las 2 reportadas + búsquedas de distintos géneros
            val trackIds = LinkedHashSet<String>()
            trackIds.add("je988Jri_pU") // Liquid Bop
            trackIds.add("gJtC-LlXaNE") // Eugene - Allis Perero
            val queries = listOf(
                "linkin park official audio",
                "green day official",
                "rock en espanol clasicos",
                "indie acoustic song",
                "electronic techno track",
                "pop hits music"
            )
            for (q in queries) {
                if (trackIds.size >= 15) break
                val (_, items) = SonoraExtractor.search("youtube", q, 15)
                for (item in items.shuffled()) {
                    if (item.duration == 0 || item.duration in 45..900) {
                        trackIds.add(item.id)
                        if (trackIds.size >= 15) break
                    }
                }
            }
            assertTrue("Should gather 15 tracks, got ${trackIds.size}", trackIds.size >= 15)

            val client = SonoraExtractor.downloader.streamClient
            val failures = mutableListOf<String>()
            var passed = 0
            // 128 KB a 128 kbps = ~8 segundos reales de música (> 5 segundos mínimos)
            val minAudioBytes = 128 * 1024

            for ((idx, vid) in trackIds.take(15).withIndex()) {
                val t0 = System.currentTimeMillis()
                try {
                    val req = Request.Builder()
                        .url("http://127.0.0.1:$port/api/stream?source=youtube&id=$vid")
                        .build()
                    client.newCall(req).execute().use { r ->
                        val ct = r.header("Content-Type").orEmpty()
                        val codec = r.header("X-Sonora-Codec").orEmpty()
                        val mode = r.header("X-Sonora-Mode") ?: "direct"
                        if (r.code != 200 || !ct.startsWith("audio/")) {
                            failures.add("#${idx + 1} [$vid] HTTP ${r.code} ct=$ct")
                        } else {
                            val stream = r.body!!.byteStream()
                            val buf = ByteArray(16 * 1024)
                            var total = 0
                            while (total < minAudioBytes) {
                                val n = stream.read(buf)
                                if (n <= 0) break
                                total += n
                            }
                            val dt = (System.currentTimeMillis() - t0).coerceAtLeast(1)
                            if (total < 64 * 1024) {
                                failures.add("#${idx + 1} [$vid] solo entregó ${total / 1024}KB en ${dt}ms")
                            } else {
                                passed++
                                println("TRACK ${idx + 1}/15 OK [$vid] $codec ($mode): ${total / 1024}KB (~8s audio) en ${dt}ms")
                            }
                        }
                    }
                } catch (e: Exception) {
                    failures.add("#${idx + 1} [$vid] ex=${e.message}")
                }
            }
            println("STRESS 15 TRACKS RESULT: $passed/15 OK, failures=${failures.size}")
            if (failures.isNotEmpty()) {
                println("FAILURES:\n" + failures.joinToString("\n"))
            }
            assertEquals("Las 15 canciones deben iniciar y entregar >5s de audio sin errores: $failures", 15, passed)
        } finally {
            SonoraExtractor.downloader.clearCookies()
            SonoraExtractor.clearStreamCache()
            srv.stop()
        }
    }
}
