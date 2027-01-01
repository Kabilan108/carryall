package expo.modules.transfers

import android.app.ForegroundServiceStartNotAllowedException
import android.content.ComponentName
import android.content.ContextWrapper
import android.content.Intent
import android.os.Build
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.io.IOException
import kotlinx.coroutines.CancellationException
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
      store.enqueue(id, "destination")
      assertTrue(store.claim(requireNotNull(store.next())))
      store.started(id, "upload")
      store.enqueue(rows[0]["id"] as String, "other")
      id
    }
    val orphan = File(root, "sources/orphan").apply { writeText("interrupted staging") }
    TransferStore(root).use { store ->
      assertFalse(orphan.exists())
      val original = requireNotNull(store.next())
      assertEquals(active, original.id)
      assertEquals("upload", store.list().last()["uploadId"])
      assertEquals("destination", store.list().last()["options"])
      store.fail(active, "offline")
      assertNotEquals(active, store.next()?.id)
      store.enqueue(active, "destination")
      assertEquals("upload", store.list().last()["uploadId"])
      store.remove(active)
      assertFalse(File(root, "sources/" + active).exists())
      assertFalse(store.claim(original))
      assertThrows(IllegalStateException::class.java) { store.started(active, "late") }
      assertEquals(2, store.list().size)
    }
  }

  @Test fun staleTaskCompletionCannotFailARetry() {
    TransferStore(folder.root).use { store ->
      store.stage(listOf(Source.text("hello")))
      val id = store.list().single()["id"] as String
      store.enqueue(id, "destination")
      val first = requireNotNull(store.next())
      assertTrue(store.claim(first))
      store.fail(id, "offline")
      store.enqueue(id, "destination")
      val retry = requireNotNull(store.next())
      assertTrue(store.claim(retry))
      store.fail(first, "late callback")
      assertTrue(store.sending(id))
      store.fail(retry, "interrupted")
      assertEquals("interrupted", store.list().single()["problem"])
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
        store.enqueue(row["id"] as String, "destination")
        UploadService.start(restricted)
      }
    }
    TransferStore(folder.root).use { store ->
      assertEquals(listOf("queued", "queued"), store.list().map { it["state"] })
      assertTrue(store.claim(requireNotNull(store.next())))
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
