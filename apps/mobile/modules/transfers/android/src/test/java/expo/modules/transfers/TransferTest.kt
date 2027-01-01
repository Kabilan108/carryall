package expo.modules.transfers

import java.io.IOException
import java.io.InputStream
import java.io.RandomAccessFile
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.CountDownLatch
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import kotlinx.coroutines.CancellationException
import okio.Buffer
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class TransferTest {
  @get:Rule val folder = TemporaryFolder()

  @Test fun distinguishesWebLinksFromOrdinaryText() {
    val link = Source.text("  https://example.org/a?b=1\n")
    val file = folder.newFile()
    link.stage(file)
    assertEquals("link", link.kind)
    assertEquals("https://example.org/a?b=1", link.url)
    assertEquals(link.url, file.readText())

    for (value in listOf(" Look at https://example.org ", "file:///tmp/x", "https://", "π\n")) {
      val source = Source.text(value)
      source.stage(file)
      assertEquals("text", source.kind)
      assertNull(source.url)
      assertEquals(value, file.readText())
    }
    assertThrows(IllegalArgumentException::class.java) { Source.text("  ") }
  }

  @Test fun treatsProviderMetadataAsUntrusted() {
    val source = Source.file("../a\\b\u0000\n", "text/plain\nforged") { "abc".byteInputStream() }
    assertEquals(".._a_b__", source.fileName)
    assertEquals("application/octet-stream", source.mediaType)
    assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
      source.stage(folder.newFile()))
  }

  @Test fun normalizesAndTruncatesAtUtf8Boundaries() {
    fun name(raw: String) = Source.file(raw, null) { error("Unexpected read") }.fileName
    assertEquals("é_👋_x_", name("e\u0301\uD800👋\uDC00x\u0000"))
    assertEquals("é".repeat(127) + "a", name("e\u0301".repeat(127) + "ab"))
    assertEquals("界".repeat(85), name("界".repeat(86)))
    assertEquals("a".repeat(251) + "👋", name("a".repeat(251) + "👋z"))
    assertEquals("a".repeat(252), name("a".repeat(252) + "👋"))
  }

  @Test fun cancellingUnlinksTheBatchAndClosesABlockedStream() {
    val staging = Staging()
    val first = folder.newFile()
    val partial = folder.newFile()
    staging.track(first)
    staging.track(partial)
    val reading = CountDownLatch(1)
    val closed = CountDownLatch(1)
    val blocked = Source.file("slow", null) {
      object : InputStream() {
        var firstRead = true
        override fun read(): Int = error("Expected buffered reads")
        override fun read(bytes: ByteArray, offset: Int, length: Int): Int {
          if (firstRead) {
            firstRead = false
            return 1
          }
          reading.countDown()
          assertTrue(closed.await(5, TimeUnit.SECONDS))
          return -1
        }
        override fun close() = closed.countDown()
      }
    }
    val worker = thread {
      assertTrue(reading.await(5, TimeUnit.SECONDS))
      staging.cancel()
    }
    assertThrows(CancellationException::class.java) { blocked.stage(partial, staging) }
    worker.join()
    assertFalse(first.exists())
    assertFalse(partial.exists())
    assertThrows(CancellationException::class.java) { staging.beginCommit() }
  }

  @Test fun streamsWithoutDependingOnProviderLength() {
    val file = folder.newFile()
    val size = 8 * 1024 * 1024 + 13
    val source = Source.file(null, null) {
      object : InputStream() {
        var left = size
        override fun read(): Int = error("Expected buffered reads")
        override fun read(bytes: ByteArray, offset: Int, length: Int): Int {
          assertTrue(length <= 64 * 1024)
          if (left == 0) return -1
          val read = minOf(left, length)
          left -= read
          return read
        }
      }
    }
    source.stage(file)
    assertEquals(size.toLong(), file.length())
  }

  @Test fun streamsAnExclusiveRangeWithAbsoluteProgress() {
    val data = ByteArray(512 * 1024) { it.toByte() }
    val file = folder.newFile().apply { writeBytes(data) }
    val sent = mutableListOf<Long>()
    val call = Range.patch(file, "https://example.org/", 37, 500001, sent::add)
    val request = call.request()
    assertEquals("1", request.header("x-carryall"))
    assertEquals("PATCH", request.method)
    val body = requireNotNull(request.body)
    assertEquals(500001L - 37, body.contentLength())
    val sink = Buffer()
    body.writeTo(sink)
    assertArrayEquals(data.copyOfRange(37, 500001), sink.readByteArray())
    assertEquals(37L, sent.first())
    assertEquals(500001L, sent.last())
    assertTrue(sent.zipWithNext().all { (a, b) -> a < b })
    assertThrows(IllegalArgumentException::class.java) {
      Range.patch(file, "https://example.org/", 0, file.length() + 1) {}
    }
  }

  @Test fun cancellationDeletesOnlyTheNamedReservationAndSurvivesAnOfflineServer() {
    val origin = ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { server ->
      server.soTimeout = 5000
      val url = "http://127.0.0.1:" + server.localPort
      val request = FutureTask {
        server.accept().use { socket ->
          socket.soTimeout = 5000
          val reader = socket.getInputStream().bufferedReader()
          val headers = generateSequence { reader.readLine() }.takeWhile { it.isNotEmpty() }.toList()
          val response = "HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n"
          socket.getOutputStream().write(response.toByteArray())
          headers
        }
      }
      thread(isDaemon = true) { request.run() }
      Range.cancel(url, "saved")
      val headers = request.get(5, TimeUnit.SECONDS)
      assertEquals("DELETE /api/uploads/saved HTTP/1.1", headers.first())
      assertTrue(headers.contains("x-carryall: 1"))
      url
    }
    Range.cancel(origin, "offline")
  }

  @Test fun cancellationInterruptsAnActiveRequestBody() {
    val file = folder.newFile()
    RandomAccessFile(file, "rw").use { it.setLength(32L * 1024 * 1024) }
    ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { server ->
      server.soTimeout = 5000
      val streaming = CountDownLatch(1)
      val call = Range.patch(file, "http://127.0.0.1:" + server.localPort, 1, file.length()) {
        if (it in 1 until file.length()) streaming.countDown()
      }
      val sending = FutureTask {
        assertThrows(IOException::class.java) { call.execute().close() }
      }
      thread(isDaemon = true) { sending.run() }
      server.accept().use { socket ->
        socket.soTimeout = 5000
        val reader = socket.getInputStream().bufferedReader()
        while (!reader.readLine().isNullOrEmpty()) {}
        assertTrue(reader.read() >= 0)
        assertTrue(streaming.await(5, TimeUnit.SECONDS))
        call.cancel()
        sending.get(5, TimeUnit.SECONDS)
        assertTrue(call.isCanceled())
      }
    }
  }

  @Test fun passesThroughRedirectStatusWithoutFollowingIt() {
    ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { server ->
      val responder = thread(isDaemon = true) {
        server.accept().use { socket ->
          socket.soTimeout = 5000
          val reader = socket.getInputStream().bufferedReader()
          while (!reader.readLine().isNullOrEmpty()) {}
          repeat(3) { reader.read() }
          val response = "HTTP/1.1 302 Found\r\nLocation: /other\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
          socket.getOutputStream().write(response.toByteArray())
        }
      }
      val file = folder.newFile().apply { writeText("abc") }
      val call = Range.patch(file, "http://127.0.0.1:" + server.localPort, 0, 3) {}
      assertEquals(302, call.execute().use { it.code })
      responder.join()
    }
  }
}
