package expo.modules.transfers

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import com.facebook.react.ReactApplication
import com.facebook.react.bridge.Arguments
import com.facebook.react.interfaces.TaskInterface
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.facebook.react.jstasks.HeadlessJsTaskEventListener
import java.lang.ref.WeakReference
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeout

internal suspend fun TaskInterface<Void>.awaitStartup() {
  runInterruptible(Dispatchers.IO) {
    check(waitForCompletion(60, TimeUnit.SECONDS) && isCompleted() && !isCancelled())
    getError()?.let { throw it }
  }
}

internal suspend fun TransferStore.runAttempt(
  row: Upload,
  cleanup: (Reservation) -> Unit,
  dispatch: suspend () -> Unit,
): Boolean {
  var advance = false
  try {
    dispatch()
    advance = true
  } catch (error: Exception) {
    currentCoroutineContext().ensureActive()
  } finally {
    withContext(NonCancellable + Dispatchers.IO) {
      release(row)
      finishCancellation(row)?.let {
        cleanup(it)
        advance = true
      }
    }
  }
  return advance
}

private inline fun startIfAllowed(start: () -> Unit): Boolean {
  try {
    start()
    return true
  } catch (denied: IllegalStateException) {
    if (Build.VERSION.SDK_INT < 31 || denied !is android.app.ForegroundServiceStartNotAllowedException) {
      throw denied
    }
    return false
  }
}

class UploadService : Service() {
  private val scope = CoroutineScope(Dispatchers.Main)
  private val notifications by lazy { getSystemService(NotificationManager::class.java)!! }
  private val wakeLock by lazy {
    getSystemService(PowerManager::class.java)!!
      .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Carryall:upload")
  }
  private var worker: Job? = null
  private var lastStart = 0
  private var workStart = 0
  private var current: Upload? = null

  override fun onBind(intent: Intent?) = null

  override fun onCreate() {
    super.onCreate()
    if (Build.VERSION.SDK_INT >= 26) {
      notifications.createNotificationChannel(
        NotificationChannel(CHANNEL, "Uploads", NotificationManager.IMPORTANCE_LOW)
      )
    }
    val initial = notification(null, 0)
    val started = startIfAllowed {
      if (Build.VERSION.SDK_INT >= 29) {
        startForeground(NOTIFICATION, initial, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
      } else {
        startForeground(NOTIFICATION, initial)
      }
    }
    if (!started) {
      scope.cancel()
      stopSelf()
      return
    }
    wakeLock.acquire(TimeUnit.HOURS.toMillis(6))
    scope.launch {
      val store = withContext(Dispatchers.IO) { TransferStore.get(applicationContext) }
      store.progress.filterNotNull().collect { progress ->
        current?.takeIf { it.token == progress.token }?.let {
          notifications.notify(NOTIFICATION, notification(it, progress.sent))
        }
      }
    }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (!scope.isActive) return START_NOT_STICKY
    lastStart = startId
    intent?.data?.let { data ->
      val row = current
      if (row != null && row.id == data.lastPathSegment && row.token == data.getQueryParameter("attempt")) {
        scope.launch(Dispatchers.IO) {
          TransferStore.get(applicationContext).cancel(row.id, row.token)
        }
      }
      if (worker?.isActive == true) return START_STICKY
      stopSelfResult(startId)
      return START_NOT_STICKY
    }
    if (intent == null && registered.value.get() == null && debuggable) {
      stopSelfResult(startId)
      return START_NOT_STICKY
    }
    workStart = startId
    if (worker?.isActive != true) {
      worker = scope.launch {
        val store = withContext(Dispatchers.IO) { TransferStore.get(applicationContext) }
        while (isActive) {
          val start = workStart
          val row = withContext(Dispatchers.IO) { store.next() }
          if (row == null) {
            if (start != workStart) continue
            stopSelfResult(lastStart)
            return@launch
          }
          val advance = store.runAttempt(row, { it.release(origin) }) { runTask(store, row) }
          current = null
          if (!advance && start == workStart) {
            stopSelfResult(lastStart)
            return@launch
          }
        }
      }
    }
    return START_STICKY
  }

  private val debuggable get() = applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0

  private suspend fun runTask(store: TransferStore, row: Upload) {
    if (!withContext(Dispatchers.IO) { store.claim(row) }) return
    current = row
    val canCancel = origin != null
    if (canCancel) notifications.notify(NOTIFICATION, notification(row, 0))
    val host = checkNotNull((application as ReactApplication).reactHost)
    if (host.currentReactContext == null && !debuggable) {
      coroutineScope {
        val startup = async { host.start().awaitStartup() }
        val cancellation = launch {
          row.stopped.first { it }
          startup.cancel()
        }
        try {
          startup.await()
        } finally {
          cancellation.cancel()
        }
      }
    }
    val context = withTimeout(60_000) {
      registered.combine(row.stopped) { ref, stopped ->
        stopped || ref.get() != null && ref.get() === host.currentReactContext
      }.first { it }
      host.currentReactContext
    }
    checkNotNull(context)
    if (!store.sending(row)) {
      check(registered.value.get() === context)
      return
    }
    if (context !== host.currentReactContext) return
    if (!canCancel) notifications.notify(NOTIFICATION, notification(row, 0))
    val tasks = HeadlessJsTaskContext.getInstance(context)
    val config = HeadlessJsTaskConfig(
      "CarryallUpload", Arguments.createMap().apply { putString("attempt", row.token) }, 0, true
    )
    val listener = object : HeadlessJsTaskEventListener {
      var task = -1
      override fun onHeadlessJsTaskStart(taskId: Int) = Unit
      override fun onHeadlessJsTaskFinish(taskId: Int) {
        if (taskId == task) {
          scope.launch(Dispatchers.IO) { store.fail(row, "Upload interrupted. Try again.") }
        }
      }
    }
    val invalidate = {
      row.stopped.value = true
    }
    host.addBeforeDestroyListener(invalidate)
    tasks.addTaskEventListener(listener)
    try {
      check(context.hasActiveReactInstance())
      listener.task = tasks.startTask(config)
      row.stopped.combine(registered) { stopped, ref ->
        stopped || ref.get() !== context
      }.first { it }
    } finally {
      host.removeBeforeDestroyListener(invalidate)
      tasks.removeTaskEventListener(listener)
    }
  }

  override fun onTimeout(startId: Int, fgsType: Int) {
    current?.let {
      it.timedOut = true
      it.stopped.value = true
    }
    scope.cancel()
    stopSelf()
  }

  override fun onDestroy() {
    scope.cancel()
    if (wakeLock.isHeld) wakeLock.release()
    super.onDestroy()
  }

  private fun notification(row: Upload?, sent: Long): Notification {
    val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(this, CHANNEL)
      else Notification.Builder(this)
    builder.setSmallIcon(android.R.drawable.stat_sys_upload)
      .setContentTitle(row?.fileName ?: "Preparing upload")
      .setOnlyAlertOnce(true)
      .setOngoing(true)
    packageManager.getLaunchIntentForPackage(packageName)?.let {
      builder.setContentIntent(PendingIntent.getActivity(this, 0, it, PendingIntent.FLAG_IMMUTABLE))
    }
    if (row != null) {
      val data = Uri.parse("carryall:/" + row.id).buildUpon()
        .appendQueryParameter("attempt", row.token).build()
      val intent = Intent(this, UploadService::class.java).setData(data)
      val cancel = PendingIntent.getService(this, 0, intent, PendingIntent.FLAG_IMMUTABLE)
      builder.addAction(Notification.Action.Builder(null, "Cancel", cancel).build())
      builder.setProgress(100, (sent * 100 / row.size.coerceAtLeast(1)).toInt(), row.size == 0L)
    }
    return builder.build()
  }

  companion object {
    private const val CHANNEL = "transfers"
    private const val NOTIFICATION = 1
    private val registered = MutableStateFlow(WeakReference<Context>(null))

    @Volatile internal var origin: String? = null
      private set

    internal fun ready(context: Context, server: String) {
      origin = server
      registered.value = WeakReference(context)
    }

    fun start(context: Context) {
      val intent = Intent(context, UploadService::class.java)
      if (Build.VERSION.SDK_INT >= 26) {
        startIfAllowed { context.startForegroundService(intent) }
      } else {
        context.startService(intent)
      }
    }
  }
}
