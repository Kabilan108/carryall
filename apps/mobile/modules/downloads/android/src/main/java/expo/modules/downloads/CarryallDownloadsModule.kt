package expo.modules.downloads

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import expo.modules.kotlin.activityresult.AppContextActivityResultLauncher
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class CarryallDownloadsModule : Module() {
  private val context
    get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()
  private lateinit var picker: AppContextActivityResultLauncher<Destination, Uri?>
  @Volatile private var active: Download? = null

  override fun definition() = ModuleDefinition {
    Name("CarryallDownloads")
    Events("onProgress")

    RegisterActivityContracts {
      picker = registerForActivityResult(CreateDocument)
    }

    OnCreate {
      val root = context.cacheDir
      appContext.modulesQueue.launch(Dispatchers.IO) { DownloadCache(root).clean() }
    }

    OnDestroy { active?.cancel() }

    AsyncFunction("download") Coroutine { request: DownloadRequest ->
      if (active != null) return@Coroutine "busy"
      val download = try {
        Download(request)
      } catch (_: IllegalArgumentException) {
        return@Coroutine "invalid"
      }
      if (request.mode == "open" && request.isPackage) return@Coroutine "package"
      active = download
      try {
        withContext(Dispatchers.IO) { runDownload(download) }
      } finally {
        active = null
      }
    }

    AsyncFunction("cancel") { id: Int ->
      active?.takeIf { it.request.id == id }?.cancel()
    }
  }

  private suspend fun runDownload(download: Download): String {
    val request = download.request
    fun progress(stage: String, bytes: Long) {
      sendEvent("onProgress", mapOf("id" to request.id, "stage" to stage, "bytes" to bytes.toDouble()))
    }

    var saving = false
    try {
      val done = DownloadCache(context.cacheDir).deliver(download, { progress("download", it) }) { file ->
        if (request.mode == "save") {
          val uri = withContext(Dispatchers.Main) {
            if (!download.beginHandoff()) return@withContext null
            picker.launch(Destination(request.fileName, request.mediaType))
          } ?: return@deliver false
          saving = true
          download.save(context, file, uri) { progress("save", it) }
          true
        } else {
          open(download, file)
        }
      }
      return if (done) "done" else "cancelled"
    } catch (_: ActivityNotFoundException) {
      return "noApp"
    } catch (_: Mismatch) {
      return "mismatch"
    } catch (error: HttpFailure) {
      return if (error.status == 404) "missing" else "failed"
    } catch (_: SecurityException) {
      return if (saving) "saveFailed" else "noApp"
    } catch (error: IOException) {
      return when {
        download.cancelled -> "cancelled"
        error is NoSpace || error.message?.contains("ENOSPC") == true -> "full"
        saving -> "saveFailed"
        else -> "failed"
      }
    }
  }

  private suspend fun open(download: Download, file: File): Boolean {
    val request = download.request
    val intent = request.outgoing(context, file)
    val target = if (request.mode == "share") Intent.createChooser(intent, null) else intent
    return withContext(Dispatchers.Main) {
      if (!download.beginHandoff()) return@withContext false
      appContext.throwingActivity.startActivity(target)
      true
    }
  }
}
