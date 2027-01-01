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
          sendEvent("onProgress", mapOf("id" to it.id, "sent" to it.sent.toDouble()))
        }
      }
    }

    OnDestroy { listeners.cancel() }

    AsyncFunction("list") { store.list() }

    AsyncFunction("importFiles") Coroutine { uris: List<String> ->
      withContext(Dispatchers.IO) {
        store.stage(uris.map { context.document(Uri.parse(it)) })
      }
    }

    AsyncFunction("enqueue") { id: String, options: String ->
      store.enqueue(id, options)
      UploadService.start(context)
    }

    AsyncFunction("started") { id: String, uploadId: String -> store.started(id, uploadId) }

    AsyncFunction("sendRange") Coroutine { id: String, url: String, start: Long, end: Long ->
      withContext(Dispatchers.IO) { store.sendRange(id, url, start, end) }
    }

    AsyncFunction("complete") { id: String -> store.remove(id) }
    AsyncFunction("fail") { id: String, problem: String -> store.fail(id, problem) }
    AsyncFunction("cancel") { id: String -> store.remove(id) }

    AsyncFunction("recover") {
      if (store.next() != null) UploadService.start(context)
    }
  }
}
