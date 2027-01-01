package expo.modules.downloads

import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import expo.modules.kotlin.records.Required
import expo.modules.kotlin.types.OptimizedRecord
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.security.MessageDigest
import java.util.concurrent.TimeUnit
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request

@OptimizedRecord
data class DownloadRequest(
  @Field @Required val id: Int,
  @Field @Required val mode: String,
  @Field @Required val origin: String,
  @Field @Required val path: String,
  @Field @Required val fileName: String,
  @Field @Required val mediaType: String,
  @Field @Required val sha256: String,
  @Field @Required val size: Double,
  @Field val versionCode: Double? = null,
) : Record {
  fun url(): HttpUrl {
    require(mode in setOf("save", "open", "share", "update"))
    if (mode == "update") {
      require(isPackage && fileName == localName && versionCode != null)
      require(versionCode in 1.0..Int.MAX_VALUE.toDouble() && versionCode.toInt().toDouble() == versionCode)
    } else {
      require(versionCode == null)
    }
    require(size in 0.0..9007199254740991.0 && size.toLong().toDouble() == size)
    require(sha256.matches(Regex("[0-9a-f]{64}")))
    require(fileName.isNotEmpty() && fileName != "." && fileName != "..")
    require(fileName.toByteArray().size <= 255)
    require(!fileName.contains(Regex("""[/\p{Cc}\p{Cs}]""")))
    require(mediaType.matches(Regex("""[\w.+-]+/[\w.+-]+""")))
    require(origin.matches(Regex("""https?://[a-zA-Z0-9.-]+(:\d+)?""")))
    require(path.matches(Regex("""/f/[0-9a-f]{16,64}/(?:[a-zA-Z0-9!~*'()._-]|%[0-9a-fA-F]{2}){1,255}+""")))
    val url = (origin + path).toHttpUrl()
    val segments = url.pathSegments
    require(segments.size == 3 && sha256.startsWith(segments[1]) && segments[2] == fileName)
    return url
  }

  val isPackage: Boolean
    get() = fileName.trimEnd().endsWith(".apk", ignoreCase = true) ||
      mediaType.equals("application/vnd.android.package-archive", ignoreCase = true)

  val localName: String
    get() = fileName
      .replace(Regex("""[/\\\p{Cc}\p{Cs}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]"""), "_")
      .ifBlank { "download" }
}

internal class Mismatch : IOException()
internal class HttpFailure(val status: Int) : IOException()
internal class NoSpace : IOException()
internal class InvalidPackage : IOException()
internal class NeedsPermission : IOException()

internal class Download(val request: DownloadRequest) {
  private val call = client.newCall(
    Request.Builder().url(request.url()).header("Accept-Encoding", "identity").build()
  )
  val cancelled get() = call.isCanceled()
  private var committed = false

  @Synchronized fun cancel() {
    if (!committed) call.cancel()
  }

  @Synchronized fun beginHandoff(): Boolean {
    if (cancelled) return false
    committed = true
    return true
  }

  fun receive(file: File, progress: (Long) -> Unit) {
    call.execute().use { response ->
      if (response.code != 200) throw HttpFailure(response.code)
      val body = response.body ?: throw Mismatch()
      if (body.contentLength() >= 0 && body.contentLength() != request.size.toLong()) throw Mismatch()
      progress(0)
      val digest = MessageDigest.getInstance("SHA-256")
      file.outputStream().use { output ->
        copy(body.byteStream(), output, progress, digest)
        output.fd.sync()
      }
      val hash = digest.digest().joinToString("") { "%02x".format(it) }
      if (hash != request.sha256 || file.length() != request.size.toLong()) throw Mismatch()
    }
  }

  fun writeDocument(file: File, progress: (Long) -> Unit, open: () -> OutputStream?) {
    progress(0)
    file.inputStream().use { input ->
      val stream = try {
        open() ?: throw IOException("Cannot open document")
      } catch (error: IllegalArgumentException) {
        throw IOException(error)
      } catch (error: UnsupportedOperationException) {
        throw IOException(error)
      }
      stream.use { copy(input, it, progress) }
    }
  }

  fun copy(input: InputStream, output: OutputStream, progress: (Long) -> Unit, digest: MessageDigest? = null) {
    val buffer = ByteArray(64 * 1024)
    var previous = System.nanoTime()
    var bytes = 0L
    val size = request.size.toLong()
    while (true) {
      if (cancelled) throw IOException("Cancelled")
      val count = input.read(buffer)
      if (count == -1) break
      bytes += count
      if (bytes > size) throw Mismatch()
      output.write(buffer, 0, count)
      digest?.update(buffer, 0, count)
      val now = System.nanoTime()
      if (bytes == size || now - previous >= 250_000_000) {
        progress(bytes)
        previous = now
      }
    }
    if (bytes != size) throw Mismatch()
  }

  companion object {
    private val client = OkHttpClient.Builder()
      .followRedirects(false)
      .followSslRedirects(false)
      .retryOnConnectionFailure(false)
      .readTimeout(60, TimeUnit.SECONDS)
      .build()
  }
}
