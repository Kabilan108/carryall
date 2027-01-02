package expo.modules.transfers

import java.io.EOFException
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.util.concurrent.TimeUnit
import okhttp3.Call
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okio.BufferedSink

internal object Range {
  private val client = OkHttpClient.Builder()
    .followRedirects(false)
    .followSslRedirects(false)
    .retryOnConnectionFailure(false)
    .writeTimeout(60, TimeUnit.SECONDS)
    .build()

  fun cancel(origin: String, uploadId: String) {
    if (uploadId.isBlank() || uploadId == "." || uploadId == "..") return
    val url = origin.toHttpUrlOrNull()?.newBuilder()
      ?.addPathSegments("api/uploads")?.addPathSegment(uploadId)?.build() ?: return
    val request = Request.Builder().url(url).header("x-carryall", "1").delete().build()
    val call = client.newCall(request)
    call.timeout().timeout(5, TimeUnit.SECONDS)
    try {
      call.execute().close()
    } catch (_: IOException) {
      return
    }
  }

  fun patch(file: File, url: String, start: Long, end: Long, progress: (Long) -> Unit): Call {
    require(start >= 0 && start < end && end <= file.length()) { "Invalid upload range" }
    val body = object : RequestBody() {
      override fun contentType() = "application/octet-stream".toMediaType()
      override fun contentLength() = end - start
      override fun isOneShot() = true

      override fun writeTo(sink: BufferedSink) {
        RandomAccessFile(file, "r").use { input ->
          input.seek(start)
          val buffer = ByteArray(64 * 1024)
          var offset = start
          var previous = System.nanoTime()
          progress(start)
          while (offset < end) {
            val count = input.read(buffer, 0, minOf(buffer.size.toLong(), end - offset).toInt())
            if (count == -1) throw EOFException("Incomplete staged file")
            sink.write(buffer, 0, count)
            offset += count
            val now = System.nanoTime()
            if (offset == end || now - previous >= 250_000_000) {
              progress(offset)
              previous = now
            }
          }
        }
      }
    }
    val request = Request.Builder().url(url).header("x-carryall", "1").patch(body).build()
    return client.newCall(request)
  }
}
