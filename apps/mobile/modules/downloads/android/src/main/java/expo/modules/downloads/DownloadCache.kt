package expo.modules.downloads

import java.io.File
import java.io.IOException
import java.util.UUID
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

internal class DownloadCache(root: File) {
  private val incoming = File(root, "carryall-incoming")
  private val outgoing = File(root, "carryall-outgoing")

  private fun discardParts() {
    incoming.listFiles()?.forEach { if (it.isFile && it.extension == "part") it.delete() }
  }

  suspend fun clean() = lock.withLock {
    discardParts()
    prune(0, 0)
  }

  private fun prune(reserved: Long, slots: Int) {
    val cutoff = System.currentTimeMillis() - 24 * 60 * 60 * 1000L
    var bytes = reserved
    var count = slots
    for (dir in outgoing.listFiles().orEmpty().sortedByDescending { it.lastModified() }) {
      val file = dir.listFiles()?.singleOrNull()
      if (file == null || dir.lastModified() < cutoff || count >= 8 ||
        (count > 0 && bytes + file.length() > 512L * 1024 * 1024)) {
        dir.deleteRecursively()
      } else {
        count++
        bytes += file.length()
      }
    }
  }

  suspend fun deliver(
    download: Download,
    progress: (Long) -> Unit,
    handoff: suspend (File) -> Boolean,
  ): Boolean = lock.withLock {
    incoming.mkdirs()
    discardParts()
    val required = download.request.size.toLong()
    if (required > incoming.usableSpace) {
      for (dir in outgoing.listFiles().orEmpty().sortedBy { it.lastModified() }) {
        dir.deleteRecursively()
        if (required <= incoming.usableSpace) break
      }
      if (required > incoming.usableSpace) throw NoSpace()
    }
    val temp = File.createTempFile("download", ".part", incoming)
    try {
      download.receive(temp, progress)
      if (download.cancelled) return false
      if (download.request.mode == "save") return handoff(temp)

      prune(temp.length(), 1)
      val dir = File(outgoing, UUID.randomUUID().toString())
      if (!dir.mkdirs()) throw IOException("Cannot create outgoing folder")
      var delivered = false
      try {
        val file = File(dir, download.request.localName)
        if (!temp.renameTo(file)) throw IOException("Cannot move verified file")
        delivered = handoff(file)
        delivered
      } finally {
        if (!delivered) dir.deleteRecursively()
      }
    } finally {
      temp.delete()
    }
  }

  companion object {
    private val lock = Mutex()
  }
}
