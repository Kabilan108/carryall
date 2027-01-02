package expo.modules.transfers

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteFullException
import android.system.ErrnoException
import android.system.OsConstants
import java.io.File
import java.io.IOException
import java.util.UUID
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.Call
import org.json.JSONObject

internal class InsufficientSpace(cause: Throwable) : IOException("Not enough space on this device", cause)

internal class Upload(val id: String, val fileName: String, val size: Long) {
  val token = UUID.randomUUID().toString()
  val stopped = MutableStateFlow(false)
  @Volatile var timedOut = false
  var awaitingReservation = false
}
internal data class Progress(val token: String, val sent: Long)

internal class Reservation(val options: String?, val uploadId: String?) {
  fun forServer(origin: String): String? {
    val encoded = options ?: return null
    val saved = runCatching { JSONObject(encoded).getString("origin") }.getOrNull()
    return uploadId?.takeIf { origin == saved }
  }

  fun release(origin: String?) {
    if (origin != null) forServer(origin)?.let { Range.cancel(origin, it) }
  }
}

private class Cancellation(val row: Upload, val saved: Reservation) {
  val response = if (row.awaitingReservation) CompletableDeferred<String>() else null
}

internal class TransferStore(root: File) : AutoCloseable {
  private val files = File(root, "sources").apply { mkdirs() }
  private val db = SQLiteDatabase.openOrCreateDatabase(File(root, "queue.db"), null)
  @Volatile private var attempt: Upload? = null
  private var cancelled: Cancellation? = null
  private var patch: Pair<String, Call>? = null
  val changes = MutableStateFlow(0L)
  val progress = MutableStateFlow<Progress?>(null)

  init {
    db.execSQL("""
      CREATE TABLE IF NOT EXISTS transfers (
        id TEXT PRIMARY KEY, batch TEXT NOT NULL, fileName TEXT NOT NULL,
        mediaType TEXT NOT NULL, size INTEGER NOT NULL, kind TEXT NOT NULL,
        url TEXT, sha256 TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'draft',
        options TEXT, uploadId TEXT, problem TEXT
      )
    """)
    val ids = db.rawQuery("SELECT id FROM transfers", null).use { cursor ->
      buildSet { while (cursor.moveToNext()) add(cursor.getString(0)) }
    }
    files.listFiles()?.filterNot { it.name in ids }?.forEach { it.delete() }
  }

  fun stage(sources: List<Source>, staging: Staging = Staging()): String {
    require(sources.isNotEmpty()) { "No files to share" }
    val batch = UUID.randomUUID().toString()
    try {
      val rows = sources.map { source ->
        val file = File(files, UUID.randomUUID().toString())
        staging.track(file)
        val hash = source.stage(file, staging)
        ContentValues().apply {
          put("id", file.name)
          put("batch", batch)
          put("fileName", source.fileName)
          put("mediaType", source.mediaType)
          put("size", file.length())
          put("kind", source.kind)
          put("url", source.url)
          put("sha256", hash)
        }
      }
      synchronized(this) {
        db.beginTransaction()
        try {
          for (row in rows) db.insertOrThrow("transfers", null, row)
          staging.beginCommit()
          db.setTransactionSuccessful()
        } finally {
          db.endTransaction()
        }
        changes.value++
      }
      return batch
    } catch (error: Exception) {
      staging.discard()
      val full = generateSequence<Throwable>(error) { it.cause }.any {
        it is SQLiteFullException || it is ErrnoException && it.errno == OsConstants.ENOSPC ||
          it.message?.contains("ENOSPC") == true
      }
      if (full) throw InsufficientSpace(error)
      throw error
    }
  }

  @Synchronized
  fun list(): List<Map<String, Any>> =
    db.rawQuery("SELECT * FROM transfers ORDER BY rowid", null).use { cursor ->
      val names = cursor.columnNames
      buildList {
        while (cursor.moveToNext()) {
          add(buildMap {
            for ((index, key) in names.withIndex()) {
              if (!cursor.isNull(index)) {
                put(key, if (key == "size") cursor.getDouble(index) else cursor.getString(index))
              }
            }
            val current = attempt?.takeIf { it.id == get("id") && !it.stopped.value }
            if (current != null) put("attempt", current.token)
            put("sent", progress.value?.takeIf { it.token == current?.token }?.sent?.toDouble() ?: 0.0)
          })
        }
      }
    }

  @Synchronized
  fun hasDrafts(): Boolean =
    db.rawQuery("SELECT 1 FROM transfers WHERE state = 'draft' LIMIT 1", null).use { it.moveToFirst() }

  @Synchronized
  fun discard(batch: String) {
    val ids = db.rawQuery("SELECT id FROM transfers WHERE batch = ? AND state = 'draft'",
      arrayOf(batch)).use { cursor ->
      buildList { while (cursor.moveToNext()) add(cursor.getString(0)) }
    }
    if (ids.isEmpty()) return
    db.delete("transfers", "batch = ? AND state = 'draft'", arrayOf(batch))
    ids.forEach { File(files, it).delete() }
    changes.value++
  }

  private fun reservation(id: String): Reservation? =
    db.rawQuery("SELECT options, uploadId FROM transfers WHERE id = ?", arrayOf(id)).use { cursor ->
      if (cursor.moveToFirst()) Reservation(cursor.getString(0), cursor.getString(1)) else null
    }

  @Synchronized
  fun enqueue(ids: List<String>, options: String): List<Reservation> {
    require(ids.isNotEmpty() && options.isNotBlank())
    val retired = mutableListOf<Reservation>()
    db.beginTransaction()
    try {
      for (id in ids) {
        val previous = checkNotNull(reservation(id)) { "Transfer is missing" }
        val values = ContentValues().apply {
          put("state", "queued")
          put("options", options)
          putNull("problem")
          if (previous.options != options) {
            putNull("uploadId")
            if (previous.uploadId != null) retired.add(previous)
          }
        }
        check(db.update("transfers", values,
          "id = ? AND state IN ('draft', 'failed')", arrayOf(id)) == 1) { "Already queued" }
      }
      db.setTransactionSuccessful()
    } finally {
      db.endTransaction()
    }
    changes.value++
    return retired
  }

  @Synchronized
  fun next(): Upload? =
    db.rawQuery("""
      SELECT id, fileName, size FROM transfers WHERE state IN ('sending', 'queued')
      ORDER BY state = 'sending' DESC, rowid LIMIT 1
    """, null).use { cursor ->
      if (cursor.moveToFirst()) Upload(cursor.getString(0), cursor.getString(1), cursor.getLong(2))
      else null
    }

  @Synchronized
  fun claim(row: Upload): Boolean {
    if (attempt != null || cancelled != null) return false
    val changed = db.update("transfers", ContentValues().apply { put("state", "sending") },
      "id = ? AND state IN ('queued', 'sending')", arrayOf(row.id))
    if (changed > 0) {
      attempt = row
      changes.value++
    }
    return changed > 0
  }

  fun sending(row: Upload) = attempt === row && !row.stopped.value

  fun release(row: Upload) {
    val call = synchronized(this) {
      if (attempt !== row) return
      if (row.timedOut) markFailed(row.id, "Android paused this upload. Try again.")
      stop(row.id)
    }
    call?.cancel()
  }

  private fun active(token: String) = attempt?.takeIf { it.token == token && !it.stopped.value }

  @Synchronized
  fun reserving(token: String) {
    checkNotNull(active(token)) { "Transfer canceled" }.awaitingReservation = true
  }

  @Synchronized
  fun started(token: String, uploadId: String) {
    require(uploadId.isNotBlank())
    cancelled?.takeIf { it.row.token == token }?.response?.complete(uploadId)
    val row = checkNotNull(active(token)) { "Transfer canceled" }
    check(db.update("transfers", ContentValues().apply { put("uploadId", uploadId) },
      "id = ? AND state = 'sending'", arrayOf(row.id)) == 1) { "Transfer canceled" }
    row.awaitingReservation = false
    changes.value++
  }

  fun sendRange(token: String, url: String, start: Long, end: Long): Int {
    val call = synchronized(this) {
      val id = checkNotNull(active(token)) { "Transfer canceled" }.id
      check(patch == null) { "An upload is already active" }
      Range.patch(File(files, id), url, start, end) { sent ->
        synchronized(this) {
          if (patch?.first == token && active(token) != null) progress.value = Progress(token, sent)
        }
      }.also { patch = token to it }
    }
    try {
      return call.execute().use { it.code }
    } finally {
      synchronized(this) {
        if (patch?.second === call) patch = null
      }
    }
  }

  private fun markFailed(id: String, problem: String) {
    db.update("transfers", ContentValues().apply {
      put("state", "failed")
      put("problem", problem)
    }, "id = ? AND state = 'sending'", arrayOf(id))
  }

  fun fail(row: Upload, problem: String) = fail(row.token, problem)

  fun fail(token: String, problem: String) {
    val call = synchronized(this) {
      val id = active(token)?.id ?: return
      markFailed(id, problem)
      stop(id)
    }
    call?.cancel()
  }

  fun complete(token: String) {
    val call = synchronized(this) {
      val row = active(token) ?: return
      remove(row.id)
    }
    call?.cancel()
  }

  fun cancel(id: String, token: String? = null): Reservation? {
    val pending: Reservation
    val row: Upload?
    val call = synchronized(this) {
      row = attempt?.takeIf { it.id == id }
      if (token != null && (row == null || active(token) !== row)) return null
      pending = reservation(id) ?: return null
      val detached = remove(id)
      if (row != null) cancelled = Cancellation(row, pending)
      detached
    }
    call?.cancel()
    return if (row == null) pending else null
  }

  suspend fun finishCancellation(row: Upload): Reservation? {
    val cleanup = synchronized(this) { cancelled?.takeIf { it.row === row } } ?: return null
    try {
      val received = cleanup.response?.let { withTimeoutOrNull(5000) { it.await() } }
      val pending = cleanup.saved
      return Reservation(pending.options, received ?: pending.uploadId)
    } finally {
      synchronized(this) {
        if (cancelled === cleanup) cancelled = null
      }
    }
  }

  private fun remove(id: String): Call? {
    check(db.delete("transfers", "id = ?", arrayOf(id)) == 1)
    File(files, id).delete()
    return stop(id)
  }

  private fun stop(id: String): Call? {
    val row = attempt?.takeIf { it.id == id }
    val call = if (row != null) patch?.second else null
    if (row != null) {
      row.stopped.value = true
      attempt = null
      patch = null
      progress.value = null
    }
    changes.value++
    return call
  }

  override fun close() = db.close()

  companion object {
    private var instance: TransferStore? = null

    @Synchronized
    fun get(context: Context): TransferStore =
      instance ?: TransferStore(File(context.noBackupFilesDir, "transfers")).also { instance = it }
  }
}
