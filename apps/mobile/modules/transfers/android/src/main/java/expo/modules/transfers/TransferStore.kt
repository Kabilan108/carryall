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
import kotlinx.coroutines.flow.MutableStateFlow
import okhttp3.Call
import org.json.JSONObject

internal class InsufficientSpace(cause: Throwable) : IOException("Not enough space on this device", cause)

internal class Upload(val id: String, val fileName: String, val size: Long) {
  val token = UUID.randomUUID().toString()
}
internal data class Progress(val token: String, val sent: Long)

internal class Reservation(val options: String?, val uploadId: String?) {
  fun release(origin: String?) {
    if (origin == null || options == null || uploadId == null) return
    val saved = runCatching { JSONObject(options).getString("origin") }.getOrNull()
    if (origin == saved) Range.cancel(origin, uploadId)
  }
}

internal class TransferStore(root: File) : AutoCloseable {
  private val files = File(root, "sources").apply { mkdirs() }
  private val db = SQLiteDatabase.openOrCreateDatabase(File(root, "queue.db"), null)
  private var attempt: Upload? = null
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

  fun stage(sources: List<Source>, staging: Staging = Staging()) {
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
            val current = attempt?.takeIf { it.id == get("id") }
            if (current != null) put("attempt", current.token)
            put("sent", progress.value?.takeIf { it.token == current?.token }?.sent?.toDouble() ?: 0.0)
          })
        }
      }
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
    if (attempt != null) return false
    val changed = db.update("transfers", ContentValues().apply { put("state", "sending") },
      "id = ? AND state IN ('queued', 'sending')", arrayOf(row.id))
    if (changed > 0) {
      attempt = row
      changes.value++
    }
    return changed > 0
  }

  @Synchronized
  fun sending(row: Upload) = attempt === row

  @Synchronized
  fun release(row: Upload) {
    if (sending(row)) stop(row.id)
  }

  private fun active(token: String) = checkNotNull(attempt?.takeIf { it.token == token }) {
    "Transfer canceled"
  }

  @Synchronized
  fun started(token: String, uploadId: String) {
    val id = active(token).id
    require(uploadId.isNotBlank())
    check(db.update("transfers", ContentValues().apply { put("uploadId", uploadId) },
      "id = ? AND state = 'sending'", arrayOf(id)) == 1) { "Transfer canceled" }
    changes.value++
  }

  fun sendRange(token: String, url: String, start: Long, end: Long): Int {
    val call = synchronized(this) {
      val id = active(token).id
      check(patch == null) { "An upload is already active" }
      Range.patch(File(files, id), url, start, end) { sent ->
        synchronized(this) {
          if (patch?.first == token) progress.value = Progress(token, sent)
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

  @Synchronized
  fun fail(row: Upload, problem: String) {
    fail(row.token, problem)
  }

  @Synchronized
  fun fail(token: String, problem: String) {
    val id = attempt?.takeIf { it.token == token }?.id ?: return
    if (db.update("transfers", ContentValues().apply {
        put("state", "failed")
        put("problem", problem)
      }, "id = ? AND state = 'sending'", arrayOf(id)) > 0) {
      stop(id)
    }
  }

  @Synchronized
  fun complete(token: String) {
    attempt?.takeIf { it.token == token }?.let { remove(it.id) }
  }

  @Synchronized
  fun cancel(id: String, token: String? = null): Reservation? {
    if (token != null && (attempt?.token != token || attempt?.id != id)) return null
    val pending = reservation(id) ?: return null
    remove(id)
    return pending
  }

  private fun remove(id: String) {
    if (db.delete("transfers", "id = ?", arrayOf(id)) > 0) {
      stop(id)
      File(files, id).delete()
    }
  }

  private fun stop(id: String) {
    if (attempt?.id == id) {
      attempt = null
      patch?.second?.cancel()
      patch = null
      progress.value = null
    }
    changes.value++
  }

  override fun close() = db.close()

  companion object {
    private var instance: TransferStore? = null

    @Synchronized
    fun get(context: Context): TransferStore =
      instance ?: TransferStore(File(context.noBackupFilesDir, "transfers")).also { instance = it }
  }
}
