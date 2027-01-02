package expo.modules.downloads

import android.app.Activity
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract
import androidx.activity.result.ActivityResult
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.FileProvider
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import java.io.File
import java.io.IOException
import java.util.UUID
import kotlinx.coroutines.CompletableDeferred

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
  val uri = context.outgoingUri(file)
  val intent = if (mode == "share") {
    Intent(Intent.ACTION_SEND).setType(mediaType).putExtra(Intent.EXTRA_STREAM, uri)
  } else {
    Intent(Intent.ACTION_VIEW).setDataAndType(uri, mediaType)
  }
  return intent.grantRead(localName, uri)
}

internal fun Context.outgoingUri(file: File): Uri =
  FileProvider.getUriForFile(this, "$packageName.downloads", file)

internal fun Intent.grantRead(label: String, uri: Uri): Intent {
  clipData = ClipData.newRawUri(label, uri)
  return addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
}

internal suspend fun DownloadRequest.pickDocument(
  registry: ActivityResultRegistry,
  lifecycle: Lifecycle,
): Uri? {
  if (!lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) {
    throw IOException("No active window to choose a destination")
  }
  val result = CompletableDeferred<ActivityResult?>()
  val observer = LifecycleEventObserver { _, event ->
    if (event == Lifecycle.Event.ON_DESTROY) result.complete(null)
  }
  val launcher = registry.register(
    "carryall-save-${UUID.randomUUID()}",
    ActivityResultContracts.StartActivityForResult(),
  ) { result.complete(it) }
  try {
    lifecycle.addObserver(observer)
    launcher.launch(
      Intent(Intent.ACTION_CREATE_DOCUMENT)
        .addCategory(Intent.CATEGORY_OPENABLE)
        .setType(mediaType)
        .putExtra(Intent.EXTRA_TITLE, localName)
    )
    val picked = result.await() ?: return null
    if (picked.resultCode == Activity.RESULT_CANCELED) return null
    return picked.data?.data?.takeIf { picked.resultCode == Activity.RESULT_OK && it.scheme == "content" }
      ?: throw IOException("Invalid document result")
  } finally {
    lifecycle.removeObserver(observer)
    launcher.unregister()
  }
}

internal fun Download.save(context: Context, file: File, uri: Uri, progress: (Long) -> Unit) {
  writeDocument(file, progress) {
    if (!DocumentsContract.isDocumentUri(context, uri)) throw IOException("Invalid destination")
    context.contentResolver.openOutputStream(uri, "wt")
  }
}
