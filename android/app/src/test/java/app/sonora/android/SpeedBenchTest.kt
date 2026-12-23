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
}
