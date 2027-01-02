package expo.modules.transfers

import android.content.Context
import android.net.Uri
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class CarryallTransfersModule : Module() {
  private val context: Context
    get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()

  private val store get() = TransferStore.get(context)
  private val listeners = CoroutineScope(SupervisorJob() + Dispatchers.IO)

  override fun definition() = ModuleDefinition {
    Name("CarryallTransfers")
    Events("onChange", "onProgress")

    OnCreate {
      listeners.launch {
        store.changes.collect { sendEvent("onChange", emptyMap()) }
      }
      listeners.launch {
        store.progress.filterNotNull().collect {
          sendEvent("onProgress", mapOf("attempt" to it.token, "sent" to it.sent.toDouble()))
        }
      }
    }

    OnDestroy { listeners.cancel() }

    Function("ready") { origin: String ->
      UploadService.ready(checkNotNull(appContext.reactContext), origin)
    }

    AsyncFunction("list") { store.list() }

    AsyncFunction("importFiles") Coroutine { uris: List<String> ->
      withContext(Dispatchers.IO) {
        try {
          store.stage(uris.map { context.document(Uri.parse(it)) })
          true
        } catch (_: InsufficientSpace) {
          false
        }
      }
    }

    AsyncFunction("enqueue") Coroutine { ids: List<String>, options: String ->
      val application = context
      withContext(Dispatchers.IO) {
        store.enqueue(ids, options).forEach { it.release(UploadService.origin) }
        UploadService.start(application)
      }
    }

    AsyncFunction("discard") { batch: String -> store.discard(batch) }
    AsyncFunction("returnToSender") Coroutine { batch: String ->
      val waiting = withContext(Dispatchers.IO) { store.hasDrafts() }
      withContext(Dispatchers.Main) {
        if (shareReturn.take(batch) && !waiting) appContext.currentActivity?.moveTaskToBack(true)
      }
    }
    AsyncFunction("reserving") { token: String -> store.reserving(token) }
    AsyncFunction("started") { token: String, uploadId: String -> store.started(token, uploadId) }

    AsyncFunction("sendRange") Coroutine { token: String, url: String, start: Long, end: Long ->
      withContext(Dispatchers.IO) { store.sendRange(token, url, start, end) }
    }

    AsyncFunction("complete") { token: String -> store.complete(token) }
    AsyncFunction("fail") { token: String, problem: String -> store.fail(token, problem) }
    AsyncFunction("cancel") Coroutine { id: String ->
      withContext(Dispatchers.IO) { store.cancel(id)?.release(UploadService.origin) }
    }

    AsyncFunction("recover") {
      if (store.next() != null) UploadService.start(context)
    }
  }
}
