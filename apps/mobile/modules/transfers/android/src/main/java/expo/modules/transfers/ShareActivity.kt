package expo.modules.transfers

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.OpenableColumns
import android.widget.TextView
import android.widget.Toast
import java.io.IOException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.runInterruptible

internal fun Context.document(uri: Uri): Source {
  require(uri.scheme == "content" && !uri.authority.isNullOrBlank()) { "Choose a content URI" }
  val authority = requireNotNull(uri.authority).substringAfterLast('@')
  require(packageManager.resolveContentProvider(authority, 0)?.applicationInfo?.uid != applicationInfo.uid) {
    "Cannot import a private Carryall URI"
  }
  val name = runCatching {
    contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
      val index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
      if (index >= 0 && cursor.moveToFirst()) cursor.getString(index) else null
    }
  }.getOrNull()
  val type = runCatching { contentResolver.getType(uri) }.getOrNull()
  return Source.file(name, type) {
    contentResolver.openInputStream(uri) ?: throw IOException("Could not open shared file")
  }
}

internal fun Context.sources(intent: Intent): List<Source> {
  require(intent.action == Intent.ACTION_SEND || intent.action == Intent.ACTION_SEND_MULTIPLE)
  val streams = when (val extra = intent.extras?.get(Intent.EXTRA_STREAM)) {
    null -> emptyList()
    is Uri -> listOf(extra)
    is List<*> -> extra.map { requireNotNull(it as? Uri) }
    else -> error("Invalid share")
  }
  if (streams.isNotEmpty()) return streams.map { document(it) }
  if (intent.action == Intent.ACTION_SEND_MULTIPLE) {
    val sharedText = intent.getCharSequenceArrayListExtra(Intent.EXTRA_TEXT)
    if (!sharedText.isNullOrEmpty()) return sharedText.map { Source.text(it.toString()) }
  }
  intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.let { return listOf(Source.text(it.toString())) }
  val clip = requireNotNull(intent.clipData)
  val uris = List(clip.itemCount) { clip.getItemAt(it).uri }.filterNotNull()
  if (uris.isNotEmpty()) return uris.map { document(it) }
  return List(clip.itemCount) { Source.text(requireNotNull(clip.getItemAt(it).text).toString()) }
}

class ShareActivity : Activity() {
  private val scope = CoroutineScope(Dispatchers.Main)
  private class Import(context: Context, intent: Intent) {
    private val staging = Staging()
    val result = CoroutineScope(Dispatchers.IO).async {
      runCatching {
        runInterruptible { TransferStore.get(context).stage(context.sources(intent), staging) }
      }
    }

    fun cancel() {
      if (staging.cancel()) result.cancel()
    }
  }

  private var pending: Import? = null
  private var resumed = false
  override fun onRetainNonConfigurationInstance(): Any? = pending

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val existing = lastNonConfigurationInstance as? Import
    if (existing == null && (savedInstanceState != null ||
        intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0)) {
      finish()
      return
    }
    setFinishOnTouchOutside(false)
    setContentView(TextView(this).apply {
      setPadding(64, 48, 64, 48)
      text = "Saving to Carryall…"
    })
    val work = existing ?: Import(applicationContext, intent)
    pending = work
    scope.launch {
      work.result.await().onSuccess { batch ->
        setResult(RESULT_OK)
        packageManager.getLaunchIntentForPackage(packageName)?.let {
          if (resumed) shareReturn.expect(batch)
          startActivity(it)
        }
      }.onFailure { error ->
        val message = if (error is InsufficientSpace) error.message else "Could not save this share"
        Toast.makeText(this@ShareActivity, message, Toast.LENGTH_LONG).show()
      }
      finish()
    }
  }

  override fun onResume() {
    super.onResume()
    resumed = true
  }

  override fun onPause() {
    resumed = false
    super.onPause()
  }

  override fun finish() {
    scope.cancel()
    pending?.cancel()
    super.finish()
  }

  override fun onDestroy() {
    scope.cancel()
    if (!isChangingConfigurations) pending?.cancel()
    super.onDestroy()
  }
}
