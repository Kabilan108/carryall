package expo.modules.downloads

import android.app.Activity
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract
import androidx.core.content.FileProvider
import expo.modules.kotlin.activityresult.AppContextActivityResultContract
import java.io.File
import java.io.IOException
import java.io.Serializable

class DownloadProvider : FileProvider() {
  override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor? {
    if (mode != "r") throw SecurityException("Read only")
    return super.openFile(uri, mode)
  }

  override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int =
    throw SecurityException("Read only")
}

internal fun DownloadRequest.outgoing(context: Context, file: File): Intent {
  require(mode == "share" || (mode == "open" && !isPackage))
  val uri = FileProvider.getUriForFile(context, "${context.packageName}.downloads", file)
  val intent = if (mode == "share") {
    Intent(Intent.ACTION_SEND).setType(mediaType).putExtra(Intent.EXTRA_STREAM, uri)
  } else {
    Intent(Intent.ACTION_VIEW).setDataAndType(uri, mediaType)
  }
  intent.clipData = ClipData.newRawUri(fileName, uri)
  intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
  return intent
}

internal data class Destination(val name: String, val type: String) : Serializable

internal object CreateDocument : AppContextActivityResultContract<Destination, Uri?> {
  override fun createIntent(context: Context, input: Destination) =
    Intent(Intent.ACTION_CREATE_DOCUMENT)
      .addCategory(Intent.CATEGORY_OPENABLE)
      .setType(input.type)
      .putExtra(Intent.EXTRA_TITLE, input.name)

  override fun parseResult(input: Destination, resultCode: Int, intent: Intent?): Uri? =
    intent?.data?.takeIf { resultCode == Activity.RESULT_OK && it.scheme == "content" }
}

internal fun Download.save(context: Context, file: File, uri: Uri, progress: (Long) -> Unit) {
  progress(0)
  if (!DocumentsContract.isDocumentUri(context, uri)) throw IOException("Invalid destination")
  file.inputStream().use { input ->
    val stream = context.contentResolver.openOutputStream(uri, "wt") ?: throw IOException()
    stream.use { copy(input, it, progress) }
  }
}
