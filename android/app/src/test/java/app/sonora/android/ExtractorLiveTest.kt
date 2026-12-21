package app.sonora.android

import org.junit.Test

class ExtractorLiveTest {
    @Test
    fun testDiscoverAndSearch() {
        val t0 = System.currentTimeMillis()
        try {
            val (_, items) = SonoraExtractor.discover("", "week", 10)
            println("DISCOVER week: ${items.size} items in ${System.currentTimeMillis() - t0}ms | first=${items.firstOrNull()?.title}")
        } catch (e: Exception) {
            println("DISCOVER week ERR in ${System.currentTimeMillis() - t0}ms: ${e.javaClass.simpleName}: ${e.message}")
            e.printStackTrace()
        }

        val t1 = System.currentTimeMillis()
        try {
            val (_, items) = SonoraExtractor.search("youtube", "linkin park", 5)
            println("SEARCH yt: ${items.size} items in ${System.currentTimeMillis() - t1}ms | first=${items.firstOrNull()?.title} id=${items.firstOrNull()?.id}")
            items.firstOrNull()?.let { first ->
                val t2 = System.currentTimeMillis()
                val stream = SonoraExtractor.resolveAudioStream("youtube", first.id)
                println("STREAM yt: ${stream.ext} ${stream.bitrate}kbps in ${System.currentTimeMillis() - t2}ms")
            }
        } catch (e: Exception) {
            println("SEARCH/STREAM yt ERR in ${System.currentTimeMillis() - t1}ms: ${e.javaClass.simpleName}: ${e.message}")
            e.printStackTrace()
        }
    }
}
