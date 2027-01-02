package expo.modules.transfers

import java.io.File
import java.io.InputStream
import java.io.OutputStream
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

internal class Staging {
  private val files = mutableListOf<File>()
  private var closeCopy: (() -> Unit)? = null
  private var committing = false
  @Volatile private var cancelled = false

  fun checkActive() {
    if (cancelled) throw CancellationException("Share cancelled")
  }

  @Synchronized
  fun track(file: File) {
    checkActive()
    files.add(file)
  }

  @Synchronized
  fun copying(input: InputStream, output: OutputStream) {
    checkActive()
    closeCopy = {
      runCatching { output.close() }
      runCatching { input.close() }
    }
  }

  @Synchronized
  fun copied() {
    closeCopy = null
    checkActive()
  }

  @Synchronized
  fun beginCommit() {
    checkActive()
    committing = true
  }

  @Synchronized
  fun cancel(): Boolean {
    if (committing || cancelled) return false
    cancelled = true
    val close = closeCopy
    CoroutineScope(Dispatchers.IO).launch {
      discard()
      close?.invoke()
    }
    return true
  }

  fun discard() {
    files.forEach { it.delete() }
  }
}
