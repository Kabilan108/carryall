package expo.modules.transfers

import java.io.File
import java.io.InputStream
import java.net.URI
import java.security.MessageDigest

internal class Source(
  val fileName: String,
  val mediaType: String,
  val kind: String = "file",
  val url: String? = null,
  val open: () -> InputStream,
) {
  fun stage(file: File): String {
    val digest = MessageDigest.getInstance("SHA-256")
    open().use { input ->
      file.outputStream().use { output ->
        val buffer = ByteArray(64 * 1024)
        while (true) {
          val read = input.read(buffer)
          if (read == -1) break
          output.write(buffer, 0, read)
          digest.update(buffer, 0, read)
        }
        output.fd.sync()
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
      val safeName = name.orEmpty().replace(Regex("""[/\\\p{Cc}\p{Cf}]"""), "_").trim().take(255)
      val safeType = type?.takeIf { it.matches(Regex("""[\w.+-]+/[\w.+-]+""")) }
      return Source(
        safeName.takeUnless { it.isEmpty() || it == "." || it == ".." } ?: "file",
        safeType ?: "application/octet-stream",
        open = open,
      )
    }
  }
}
