package expo.modules.transfers

import android.app.ForegroundServiceStartNotAllowedException
import android.content.ComponentName
import android.content.ContextWrapper
import android.content.Intent
import android.os.Build
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.io.IOException
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class TransferStoreTest {
  @get:Rule val folder = TemporaryFolder(InstrumentationRegistry.getInstrumentation().targetContext.cacheDir)

  @Test fun keepsBatchesSeparateAndResumesTheActiveRowFirst() {
    val root = folder.root
    val active = TransferStore(root).use { store ->
      store.stage(listOf(Source.text("first"), Source.text("second")))
      store.stage(listOf(Source.text("first")))
      val rows = store.list()
      assertEquals(rows[0]["batch"], rows[1]["batch"])
      assertNotEquals(rows[0]["batch"], rows[2]["batch"])
      assertNull(store.next())
      val id = rows[2]["id"] as String
      store.enqueue(listOf(id), "destination")
      assertTrue(store.claim(requireNotNull(store.next())))
      store.started(store.list().last()["attempt"] as String, "upload")
      store.enqueue(listOf(rows[0]["id"] as String), "other")
      id
    }
    val orphan = File(root, "sources/orphan").apply { writeText("interrupted staging") }
    TransferStore(root).use { store ->
      assertFalse(orphan.exists())
      val original = requireNotNull(store.next())
      assertEquals(active, original.id)
      assertEquals("upload", store.list().last()["uploadId"])
      assertEquals("destination", store.list().last()["options"])
      assertTrue(store.claim(original))
      store.fail(original, "offline")
      assertNotEquals(active, store.next()?.id)
      store.enqueue(listOf(active), "destination")
      assertEquals("upload", store.list().last()["uploadId"])
      store.cancel(active)
      assertFalse(File(root, "sources/" + active).exists())
      assertFalse(store.claim(original))
      assertThrows(IllegalStateException::class.java) { store.started(original.token, "late") }
      assertEquals(2, store.list().size)
    }
  }

  @Test fun staleTaskCompletionCannotFailARetry() {
    TransferStore(folder.root).use { store ->
      store.stage(listOf(Source.text("hello")))
      val id = store.list().single()["id"] as String
      store.enqueue(listOf(id), "destination")
      val first = requireNotNull(store.next())
      assertTrue(store.claim(first))
      store.fail(first, "offline")
      store.enqueue(listOf(id), "destination")
      val retry = requireNotNull(store.next())
      assertTrue(store.claim(retry))
      store.fail(first, "late callback")
      assertTrue(store.sending(retry))
      store.fail(retry, "interrupted")
      assertEquals("interrupted", store.list().single()["problem"])
    }
  }

  @Test fun reloadStopsThePatchAndOnlyTheNewAttemptCanChangeTheRow() {
    TransferStore(folder.root).use { store ->
      store.stage(listOf(Source.text("hello")))
      val id = store.list().single()["id"] as String
      store.enqueue(listOf(id), "destination")
      val first = requireNotNull(store.next())
      assertTrue(store.claim(first))
      store.started(first.token, "pending")
      assertFalse(store.claim(requireNotNull(store.next())))
      ServerSocket(0, 1, InetAddress.getByName("127.0.0.1")).use { server ->
        server.soTimeout = 5000
        val sending = FutureTask {
          assertThrows(IOException::class.java) {
            store.sendRange(first.token, "https://127.0.0.1:" + server.localPort, 0, 5)
          }
        }
        thread(isDaemon = true) { sending.run() }
        server.accept().use {
          store.release(first)
          sending.get(5, TimeUnit.SECONDS)
        }
      }
      assertFalse(store.sending(first))
      assertNull(store.list().single()["attempt"])
      val retry = requireNotNull(store.next())
      assertTrue(store.claim(retry))
      assertNotEquals(first.token, retry.token)
      store.release(first)
      store.fail(first.token, "late failure")
      store.complete(first.token)
      assertNull(store.cancel(id, first.token))
      assertThrows(IllegalStateException::class.java) { store.started(first.token, "late") }
      assertThrows(IllegalStateException::class.java) { store.sendRange(first.token, "bad", 0, 5) }
      assertTrue(store.sending(retry))
      assertEquals("pending", store.list().single()["uploadId"])
      assertEquals("hello", File(folder.root, "sources/" + id).readText())
      store.complete(retry.token)
      assertNull(store.next())
    }
  }

  @Test fun coldRestartWithNoRuntimePreservesTheReservationAndRemainingQueue() {
    TransferStore(folder.root).use { store ->
      store.stage(listOf(Source.text("first"), Source.text("second")))
      store.list().forEach { store.enqueue(listOf(it["id"] as String), "saved") }
      val active = requireNotNull(store.next())
      assertTrue(store.claim(active))
      store.started(active.token, "pending")
    }
    TransferStore(folder.root).use { store ->
      val interrupted = requireNotNull(store.next())
      runBlocking {
        assertFalse(store.runAttempt(interrupted) { error("React failed to load") })
        assertFalse(store.runAttempt(interrupted) {
          assertTrue(store.claim(interrupted))
          error("Could not dispatch headless task")
        })
      }
      assertEquals(listOf("sending", "queued"), store.list().map { it["state"] })
      assertNull(store.list().first()["attempt"])
    }
    TransferStore(folder.root).use { store ->
      val resumed = requireNotNull(store.next())
      assertTrue(store.claim(resumed))
      assertEquals("pending", store.list().first()["uploadId"])
      assertEquals("saved", store.list().first()["options"])
      store.complete(resumed.token)
      assertNotEquals(resumed.id, store.next()?.id)
    }
  }

  @Test fun deniedForegroundStartLeavesTheWholeBatchQueued() {
    assumeTrue(Build.VERSION.SDK_INT >= 31)
    val restricted = object : ContextWrapper(InstrumentationRegistry.getInstrumentation().targetContext) {
      override fun startForegroundService(service: Intent): ComponentName =
        throw ForegroundServiceStartNotAllowedException("Background start denied")
    }
    TransferStore(folder.root).use { store ->
      store.stage(listOf(Source.text("first"), Source.text("second")))
      for (row in store.list()) {
        store.enqueue(listOf(row["id"] as String), "destination")
        UploadService.start(restricted)
      }
    }
    TransferStore(folder.root).use { store ->
      assertEquals(listOf("queued", "queued"), store.list().map { it["state"] })
      assertTrue(store.claim(requireNotNull(store.next())))
    }
  }

  @Test fun confirmationIsAtomicAndEditsRetireOnlyThePreviousReservation() {
    TransferStore(folder.root).use { store ->
      store.stage(listOf(Source.text("left"), Source.text("right")))
      val ids = store.list().map { it["id"] as String }
      assertThrows(IllegalStateException::class.java) {
        store.enqueue(ids + "missing", "first choice")
      }
      assertEquals(listOf("draft", "draft"), store.list().map { it["state"] })
      store.enqueue(ids, "first choice")
      val first = requireNotNull(store.next())
      assertTrue(store.claim(first))
      store.started(first.token, "reservation")
      store.fail(first, "offline")
      assertTrue(store.enqueue(listOf(first.id), "first choice").isEmpty())
      assertEquals("reservation", store.list().first()["uploadId"])
      val retry = requireNotNull(store.next())
      assertTrue(store.claim(retry))
      store.fail(retry, "alias taken")
      val retired = store.enqueue(listOf(first.id), "edited choice").single()
      assertEquals("reservation", retired.uploadId)
      assertEquals("first choice", retired.options)
      assertNull(store.list().first()["uploadId"])
      assertEquals("first choice", store.list().last()["options"])
      assertEquals("left", File(folder.root, "sources/" + first.id).readText())
      val edited = requireNotNull(store.next())
      assertTrue(store.claim(edited))
      store.started(edited.token, "new reservation")
      assertEquals("new reservation", store.cancel(first.id, edited.token)?.uploadId)
      assertNull(store.cancel(first.id))
      assertFalse(File(folder.root, "sources/" + first.id).exists())
      assertEquals(ids.last(), store.next()?.id)
    }
  }

  @Test fun reportsInsufficientSpaceAndRemovesTheWholePartialBatch() {
    TransferStore(folder.root).use { store ->
      val full = Source.file("full", null) { throw IOException("ENOSPC") }
      assertThrows(InsufficientSpace::class.java) {
        store.stage(listOf(Source.text("first"), full))
      }
      assertTrue(store.list().isEmpty())
      assertTrue(requireNotNull(File(folder.root, "sources").list()).isEmpty())
    }
  }

  @Test fun cancellationBeforeCommitRollsBackButAfterCommitPreservesFiles() {
    TransferStore(folder.root).use { store ->
      val cancelled = Staging()
      val source = Source.file("last", null) {
        object : java.io.ByteArrayInputStream(byteArrayOf(1)) {
          override fun close() {
            cancelled.cancel()
            super.close()
          }
        }
      }
      assertThrows(CancellationException::class.java) {
        store.stage(listOf(Source.text("first"), source), cancelled)
      }
      assertTrue(store.list().isEmpty())
      assertTrue(requireNotNull(File(folder.root, "sources").list()).isEmpty())
      val committed = Staging()
      store.stage(listOf(Source.text("saved")), committed)
      assertFalse(committed.cancel())
      val id = store.list().single()["id"]
      assertEquals("saved", File(folder.root, "sources/" + id).readText())
    }
  }

  @Test fun neverPublishesAPartialBatch() {
    TransferStore(folder.root).use { store ->
      val unavailable = Source.file("closed", null) { throw IOException("grant revoked") }
      assertThrows(IOException::class.java) {
        store.stage(listOf(Source.text("first"), unavailable))
      }
      assertTrue(store.list().isEmpty())
      assertTrue(requireNotNull(File(folder.root, "sources").list()).isEmpty())
    }
  }
}
