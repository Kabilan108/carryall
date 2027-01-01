package expo.modules.transfers

import java.io.File
import java.io.InputStream
import java.net.URI
import java.nio.ByteBuffer
import java.nio.CharBuffer
import java.security.MessageDigest
import java.text.Normalizer

internal class Source(
  val fileName: String,
  val mediaType: String,
  val kind: String = "file",
  val url: String? = null,
  val open: () -> InputStream,
) {
  fun stage(file: File, staging: Staging = Staging()): String {
    val digest = MessageDigest.getInstance("SHA-256")
    open().use { input ->
      staging.checkActive()
      file.outputStream().use { output ->
        staging.copying(input, output)
        val buffer = ByteArray(64 * 1024)
        while (true) {
          staging.checkActive()
          val read = input.read(buffer)
          staging.checkActive()
          if (read == -1) break
          output.write(buffer, 0, read)
          digest.update(buffer, 0, read)
        }
        output.fd.sync()
        staging.copied()
      }
    }
    return digest.digest().joinToString("") { "%02x".format(it) }
  }

  companion object {
    fun text(value: String): Source {
      require(value.isNotBlank()) { "No text to share" }
      val trimmed = value.trim()
      val uri = runCatching { URI(trimmed) }.getOrNull()
      val link = uri?.host != null && uri.scheme?.lowercase() in setOf("http", "https")
      return if (link) {
        Source("link.txt", "text/plain", "link", trimmed) { trimmed.byteInputStream() }
      } else {
        Source("text.txt", "text/plain", "text") { value.byteInputStream() }
      }
    }

    fun file(name: String?, type: String?, open: () -> InputStream): Source {
      val cleaned = name.orEmpty().replace(Regex("""[/\\\p{Cc}\p{Cf}\p{Cs}]"""), "_").trim()
      val normalized = Normalizer.normalize(cleaned, Normalizer.Form.NFC)
      val chars = CharBuffer.wrap(normalized)
      Charsets.UTF_8.newEncoder().encode(chars, ByteBuffer.allocate(255), true)
      val safeName = normalized.substring(0, chars.position())
      val safeType = type?.takeIf { it.matches(Regex("""[\w.+-]+/[\w.+-]+""")) }
      return Source(
        safeName.takeUnless { it.isEmpty() || it == "." || it == ".." } ?: "file",
        safeType ?: "application/octet-stream",
        open = open,
      )
    }
  }
}
