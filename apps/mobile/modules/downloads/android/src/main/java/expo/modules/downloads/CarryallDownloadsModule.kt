package expo.modules.downloads

import android.content.ActivityNotFoundException
import android.content.Intent
import androidx.activity.ComponentActivity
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
  @Volatile private var active: Download? = null

  override fun definition() = ModuleDefinition {
    Name("CarryallDownloads")
    Events("onProgress")

    OnCreate {
      val root = context.cacheDir
      appContext.modulesQueue.launch(Dispatchers.IO) { DownloadCache(root).clean() }
    }

    OnDestroy { active?.cancel() }

    Function("installed") {
      val app = context.installedPackage()
      mapOf("packageName" to app.name, "versionCode" to app.versionCode.toDouble())
    }

    AsyncFunction("download") Coroutine { request: DownloadRequest ->
      if (active != null) return@Coroutine "busy"
      val download = try {
        Download(request)
      } catch (_: IllegalArgumentException) {
        return@Coroutine "invalid"
      }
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
          saving = true
          val uri = withContext(Dispatchers.Main) {
            if (!download.beginHandoff()) return@withContext null
            val activity = appContext.currentActivity as? ComponentActivity
              ?: throw IOException("No activity to choose a destination")
            request.pickDocument(activity.activityResultRegistry, activity.lifecycle)
          } ?: return@deliver false
          download.save(context, file, uri) { progress("save", it) }
          true
        } else {
          open(download, file)
        }
      }
      return if (done) "done" else "cancelled"
    } catch (_: ActivityNotFoundException) {
      return if (saving) "saveFailed" else "noApp"
    } catch (_: Mismatch) {
      return if (saving) "saveFailed" else "mismatch"
    } catch (_: InvalidPackage) {
      return "package"
    } catch (_: NeedsPermission) {
      return "permission"
    } catch (error: HttpFailure) {
      return if (error.status == 404) "missing" else "failed"
    } catch (_: SecurityException) {
      return if (saving) "saveFailed" else "noApp"
    } catch (error: IOException) {
      return when {
        download.cancelled -> "cancelled"
        saving -> "saveFailed"
        error is NoSpace || error.message?.contains("ENOSPC") == true -> "full"
        else -> "failed"
      }
    }
  }

  private suspend fun open(download: Download, file: File): Boolean {
    val request = download.request
    val installing = request.isPackage && request.mode != "share"
    val intent = if (installing) request.installer(context, file) else request.outgoing(context, file)
    val permitted = !installing || context.mayRequestInstalls()
    val target = when {
      !permitted -> context.installSettings()
      request.mode == "share" -> Intent.createChooser(intent, null)
      else -> intent
    }
    return withContext(Dispatchers.Main) {
      if (!download.beginHandoff()) return@withContext false
      try {
        appContext.throwingActivity.startActivity(target)
      } catch (error: ActivityNotFoundException) {
        if (permitted) throw error
      } catch (error: SecurityException) {
        if (permitted) throw error
      }
      if (!permitted) throw NeedsPermission()
      true
    }
  }
}
