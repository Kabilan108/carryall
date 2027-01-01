package expo.modules.transfers

import com.facebook.react.interfaces.TaskInterface
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class StartupTest {
  private class Startup(
    val completed: Boolean = true,
    val cancelled: Boolean = false,
    val failure: Exception? = null,
    val wait: () -> Boolean = { true },
  ) : TaskInterface<Void> {
    override fun waitForCompletion() = error("Expected bounded wait")
    override fun waitForCompletion(duration: Long, timeUnit: TimeUnit) = wait()
    override fun getResult(): Void? = null
    override fun getError() = failure
    override fun isCompleted() = completed
    override fun isCancelled() = cancelled
    override fun isFaulted() = failure != null
  }

  @Test fun onlySuccessfulStartupAllowsDispatch() {
    runBlocking { Startup().awaitStartup() }
    for (startup in listOf(Startup { false }, Startup(completed = false), Startup(cancelled = true))) {
      assertThrows(IllegalStateException::class.java) { runBlocking { startup.awaitStartup() } }
    }
    val failure = IOException("Failed to load bundle")
    assertEquals(failure.message, assertThrows(IOException::class.java) {
      runBlocking { Startup(failure = failure).awaitStartup() }
    }.message)
  }

  @Test fun cancellationInterruptsAWaitingWorker() = runBlocking {
    val waiting = CountDownLatch(1)
    val interrupted = CountDownLatch(1)
    val startup = Startup {
      waiting.countDown()
      try {
        CountDownLatch(1).await(5, TimeUnit.SECONDS)
      } catch (error: InterruptedException) {
        interrupted.countDown()
        throw error
      }
    }
    val job = launch(Dispatchers.Default) { startup.awaitStartup() }
    assertTrue(waiting.await(5, TimeUnit.SECONDS))
    job.cancelAndJoin()
    assertTrue(interrupted.count == 0L)
  }
}
