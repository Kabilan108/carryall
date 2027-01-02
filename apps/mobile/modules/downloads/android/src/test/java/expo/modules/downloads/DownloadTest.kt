package expo.modules.downloads

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.net.URLEncoder
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class DownloadTest {
  @get:Rule val folder = TemporaryFolder()
  private val base = DownloadRequest(
    1, "open", "https://carryall.example", "/f/ba7816bf8f01cfea/a%20%23%2B.txt",
    "a #+.txt", "text/plain",
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", 3.0
  )

  private val unusual = mapOf(
    "..\\..\\x.txt" to ".._.._x.txt",
    "\\" to "_",
    "photo\u202Egpj.exe" to "photo_gpj.exe",
    "\u2066a\u2069\u200F.txt" to "_a__.txt",
    " " to "download",
    "\u00A0\u3000" to "download",
    "%2e%2e" to "%2e%2e",
    "a b + \u4F60\u597D \uD83D\uDC69\u200D\uD83D\uDCBB.txt" to
      "a b + \u4F60\u597D \uD83D\uDC69\u200D\uD83D\uDCBB.txt",
    "\\".repeat(255) to "_".repeat(255),
  )

  private fun named(name: String) = base.copy(
    path = "/f/ba7816bf8f01cfea/" + URLEncoder.encode(name, "UTF-8").replace("+", "%20"),
    fileName = name,
  )

  private fun serve(
    response: String,
    request: DownloadRequest = base,
    progress: (Long) -> Unit = {},
    handoff: (File) -> Boolean,
  ): Boolean {
    ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { server ->
      val download = Download(request.copy(origin = "http://127.0.0.1:${server.localPort}"))
      var firstLine: String? = null
      val responder = thread(isDaemon = true) {
        server.accept().use { socket ->
          socket.soTimeout = 5000
          val reader = socket.getInputStream().bufferedReader()
          firstLine = reader.readLine()
          while (!reader.readLine().isNullOrEmpty()) {}
          socket.getOutputStream().write("HTTP/1.1 $response".toByteArray())
        }
      }
      try {
        return runBlocking {
          DownloadCache(folder.root).deliver(download, progress) { handoff(it) }
        }
      } finally {
        responder.join(5000)
        assertEquals("GET ${request.path} HTTP/1.1", firstLine)
        assertTrue(File(folder.root, "carryall-incoming").listFiles().orEmpty().isEmpty())
      }
    }
  }

  @Test fun refusesUnsafePathsAndInvalidMetadataBeforeConnecting() {
    assertEquals(base.origin + base.path, base.url().toString())
    val prefix = base.path.substringBeforeLast('/')
    val bad = listOf(
      base.copy(origin = "file:///tmp"),
      base.copy(origin = "https://user@host"),
      base.copy(origin = "https://host/path"),
      base.copy(path = "//another.example/file"),
      base.copy(path = "/alias/latest"),
      base.copy(path = "/f/aaaaaaaaaaaaaaaa/a%20%23%2B.txt"),
      base.copy(path = base.path + "?more"),
      base.copy(path = "/a/.." + base.path),
      base.copy(fileName = "different.txt"),
      base.copy(path = "$prefix/%2e%2e", fileName = ".."),
      base.copy(path = "$prefix/x%2Fy", fileName = "x/y"),
      base.copy(path = "$prefix/x\\y", fileName = "x\\y"),
      base.copy(path = "$prefix/x_y", fileName = "x\\y"),
      base.copy(path = "$prefix/", fileName = ""),
      named("."),
      named("../x"),
      named("x\ny"),
      named("x\u0085y"),
      named("\\".repeat(256)),
      base.copy(path = "$prefix/x%00y", fileName = "x\u0000y"),
      base.copy(mediaType = "text/plain\nbad"),
      base.copy(sha256 = base.sha256.dropLast(1)),
      base.copy(size = -1.0),
      base.copy(size = 0.5),
      base.copy(size = Double.NaN),
      base.copy(mode = "install"),
    )
    for (request in bad) {
      assertThrows(IllegalArgumentException::class.java) { Download(request) }
    }
    assertTrue(base.copy(fileName = "app.APK").isPackage)
    assertTrue(base.copy(mediaType = "application/vnd.android.package-archive").isPackage)
  }

  @Test fun requestsTheExactNameAndHandsOverASafeOne() {
    for ((name, safe) in unusual) {
      val request = named(name)
      assertEquals(request.origin + request.path, request.url().toString())
      for (mode in listOf("open", "share")) {
        assertFalse(serve("200 OK\r\nContent-Length: 3\r\n\r\nabc", request.copy(mode = mode)) { file ->
          assertEquals(safe, file.name)
          assertEquals(File(folder.root, "carryall-outgoing"), file.canonicalFile.parentFile.parentFile)
          assertEquals("abc", file.readText())
          false
        })
      }
      assertTrue(serve("200 OK\r\nContent-Length: 3\r\n\r\nabc", request.copy(mode = "save")) { true })
    }
  }

  @Test fun recognisesPackagesWhateverElseTheNameHolds() {
    for (name in listOf("a\\b.apk", "\u202Eapp.APK", "app\u2069.apk", "app.apk ", "app.apk\u00A0")) {
      assertTrue(name, named(name).isPackage)
    }
    assertTrue(named(" ").copy(mediaType = "application/vnd.android.package-archive").isPackage)
    for (name in unusual.keys + listOf("app.apk\\", "app.apk\u202E", "app\u202Ekpa.txt")) {
      val request = named(name)
      assertFalse(name, request.isPackage)
      assertFalse(name, request.copy(fileName = request.localName).isPackage)
    }
  }

  @Test fun acceptsAVersionCodeOnlyForPackageUpdates() {
    val path = base.path.substringBeforeLast('/') + "/carryall-12.apk"
    val update = base.copy(mode = "update", path = path, fileName = "carryall-12.apk", versionCode = 12.0)
    assertEquals(update.origin + path, update.url().toString())
    update.copy(versionCode = Int.MAX_VALUE.toDouble()).url()
    val codes = listOf(null, 0.0, -1.0, 1.5, Int.MAX_VALUE + 1.0, Double.NaN, Double.POSITIVE_INFINITY)
    val bad = codes.map { update.copy(versionCode = it) } +
      listOf("save", "open", "share").map { update.copy(mode = it) } +
      base.copy(mode = "update", versionCode = 12.0) +
      listOf("carryall\\12.apk", "\u202Ecarryall-12.apk", " ").map {
        named(it).copy(mode = "update", versionCode = 12.0, mediaType = "application/vnd.android.package-archive")
      }
    for (request in bad) {
      assertThrows(IllegalArgumentException::class.java) { Download(request) }
    }
  }

  @Test fun discardsPackagesThatCannotBeHandedOff() {
    for (failure in listOf(InvalidPackage(), NeedsPermission())) {
      assertThrows(failure.javaClass) {
        serve("200 OK\r\nContent-Length: 3\r\n\r\nabc") { throw failure }
      }
      assertFalse(folder.root.walk().any { it.isFile })
    }
  }

  @Test fun verifiesBeforeExposingAndRetainsOnlyFilesInUseByOtherApps() {
    val progress = mutableListOf<Long>()
    val ok = "200 OK\r\nContent-Length: 3\r\n\r\nabc"
    assertTrue(serve(ok, progress = progress::add) { file ->
      assertEquals("abc", file.readText())
      assertEquals(base.fileName, file.name)
      assertEquals("carryall-outgoing", file.parentFile.parentFile.name)
      true
    })
    assertEquals(0L, progress.first())
    assertEquals(3L, progress.last())
    for (mode in listOf("open", "share", "save")) {
      assertFalse(serve(ok, base.copy(mode = mode)) { false })
    }
    assertTrue(serve(ok, base.copy(mode = "save")) { file ->
      assertEquals("abc", file.readText())
      assertEquals("carryall-incoming", file.parentFile.name)
      true
    })
    assertThrows(IOException::class.java) {
      serve(ok) { throw IOException("Could not open") }
    }
    assertEquals(1, folder.root.walk().count { it.isFile })
  }

  @Test fun retriesOnAFreshConnectionWhenTheServerClosesAReusedOne() {
    ServerSocket(0, 2, InetAddress.getByName("127.0.0.1")).use { server ->
      server.soTimeout = 5000
      val request = base.copy(mode = "save", origin = "http://127.0.0.1:${server.localPort}")
      val requests = mutableListOf<String>()
      val responder = thread(isDaemon = true) {
        for (connection in listOf("first", "second")) {
          server.accept().use { socket ->
            socket.soTimeout = 5000
            val reader = socket.getInputStream().bufferedReader()
            fun receive() {
              requests += "$connection ${reader.readLine()}"
              while (!reader.readLine().isNullOrEmpty()) {}
            }
            receive()
            socket.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Length: 3\r\n\r\nabc".toByteArray())
            if (connection == "first") receive()
          }
        }
      }
      repeat(2) {
        assertTrue(runBlocking {
          DownloadCache(folder.root).deliver(Download(request), {}) { file ->
            assertEquals("abc", file.readText())
            true
          }
        })
      }
      responder.join(5000)
      assertFalse(responder.isAlive)
      val line = "GET ${request.path} HTTP/1.1"
      assertEquals(listOf("first $line", "first $line", "second $line"), requests)
    }
  }

  @Test fun refusesRedirectsAndPartialResponsesWithoutFollowingThem() {
    for ((code, description) in listOf(
      302 to "Found\r\nLocation: /another",
      206 to "Partial Content",
      404 to "Not Found",
    )) {
      val failure = assertThrows(HttpFailure::class.java) {
        serve("$code $description\r\nContent-Length: 3\r\n\r\nabc") { error("Unverified handoff") }
      }
      assertEquals(code, failure.status)
    }
  }

  @Test fun rejectsWrongBytesEvenWithoutALengthHeader() {
    for (response in listOf(
      "200 OK\r\nContent-Length: 2\r\n\r\nab",
      "200 OK\r\nContent-Length: 3\r\n\r\nab",
      "200 OK\r\n\r\nabd",
      "200 OK\r\n\r\nab",
      "200 OK\r\n\r\nabcd",
    )) {
      assertThrows(IOException::class.java) {
        serve(response) { error("Unverified handoff") }
      }
      assertFalse(folder.root.walk().any { it.isFile })
    }
  }

  @Test fun handlesEmptyFilesAndStreamsLargeCopiesInBoundedChunks() {
    val emptyHash = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    val empty = base.copy(
      size = 0.0, sha256 = emptyHash,
      path = base.path.replace(base.sha256.take(16), emptyHash.take(16))
    )
    assertTrue(serve("200 OK\r\nContent-Length: 0\r\n\r\n", empty) { it.length() == 0L })

    val size = 8 * 1024 * 1024 + 17
    val source = object : InputStream() {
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
    val file = folder.newFile()
    val download = Download(base.copy(size = size.toDouble()))
    file.outputStream().use { download.copy(source, it, {}) }
    assertEquals(size.toLong(), file.length())
  }

  @Test fun cancellationAndHandoffAreMutuallyExclusive() {
    val cancelled = Download(base)
    cancelled.cancel()
    assertFalse(cancelled.beginHandoff())
    val saving = Download(base.copy(mode = "save"))
    assertTrue(saving.beginHandoff())
    saving.cancel()
    assertFalse(saving.cancelled)
  }

  @Test fun propagatesDocumentOpenAndWriteFailuresWithoutDeletingTheDestination() {
    val download = Download(base.copy(mode = "save"))
    val source = folder.newFile().apply { writeText("abc") }
    val existing = folder.newFile().apply { writeText("prior contents") }
    for (error in listOf(IllegalArgumentException(), UnsupportedOperationException(), null)) {
      assertThrows(IOException::class.java) {
        download.writeDocument(source, {}) { if (error == null) null else throw error }
      }
    }
    val interrupted = object : OutputStream() {
      private val stream = existing.outputStream()
      override fun write(value: Int) {
        if (existing.length() > 0) throw IOException("ENOSPC")
        stream.write(value)
      }
      override fun close() = stream.close()
    }
    assertThrows(IOException::class.java) { download.writeDocument(source, {}) { interrupted } }
    assertEquals("a", existing.readText())
    assertEquals("abc", source.readText())
  }

  @Test fun firstDeliveryCleansOrphanedPartsWithoutWaitingForStartup() {
    val incoming = folder.newFolder("carryall-incoming")
    val stale = incoming.resolve("download123.part").apply { writeText("old") }
    assertTrue(serve("200 OK\r\nContent-Length: 3\r\n\r\nabc", base.copy(mode = "save")) {
      assertFalse(stale.exists())
      assertEquals(it, incoming.listFiles()?.single())
      true
    })
  }

  @Test fun cancellationInterruptsBlockedReadsAndRemovesPartialData() {
    ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { server ->
      val download = Download(base.copy(origin = "http://127.0.0.1:${server.localPort}"))
      val reading = CountDownLatch(1)
      val responder = thread(isDaemon = true) {
        server.accept().use { socket ->
          val reader = socket.getInputStream().bufferedReader()
          while (!reader.readLine().isNullOrEmpty()) {}
          socket.getOutputStream().write("HTTP/1.1 200 OK\r\nContent-Length: 3\r\n\r\na".toByteArray())
          reading.await(5, TimeUnit.SECONDS)
          download.cancel()
        }
      }
      assertThrows(IOException::class.java) {
        runBlocking {
          DownloadCache(folder.root).deliver(download, { reading.countDown() }) { error("Cancelled") }
        }
      }
      responder.join(5000)
      assertTrue(download.cancelled)
      assertEquals(0L, reading.count)
      assertFalse(folder.root.walk().any { it.isFile })
    }
  }

  @Test fun cleanupBoundsHandoffsAndRemovesAbandonedDownloads() = runBlocking {
    val abandoned = folder.newFolder("carryall-incoming").resolve("old.part").apply { writeText("abc") }
    val root = folder.newFolder("carryall-outgoing")
    val expired = root.resolve("expired").apply {
      mkdir()
      resolve("old").writeText("abc")
      setLastModified(1)
    }
    repeat(10) { root.resolve("d$it").apply { mkdir() }.resolve("file").writeText("abc") }
    DownloadCache(folder.root).clean()
    assertFalse(expired.exists())
    assertFalse(abandoned.exists())
    assertEquals(8, root.listFiles()?.size)
  }
}
