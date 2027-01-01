package expo.modules.transfers

import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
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
      assertTrue(store.claim(id))
      store.started(id, "upload")
      store.enqueue(rows[0]["id"] as String, "other")
      id
    }
    val orphan = File(root, "sources/orphan").apply { writeText("interrupted staging") }
    TransferStore(root).use { store ->
      assertFalse(orphan.exists())
      assertEquals(active, store.next()?.id)
      assertEquals("upload", store.list().last()["uploadId"])
      assertEquals("destination", store.list().last()["options"])
      store.fail(active, "offline")
      assertNotEquals(active, store.next()?.id)
      store.enqueue(active, "destination")
      assertEquals("upload", store.list().last()["uploadId"])
      store.remove(active)
      assertFalse(File(root, "sources/" + active).exists())
      assertFalse(store.claim(active))
      assertThrows(IllegalStateException::class.java) { store.started(active, "late") }
      assertEquals(2, store.list().size)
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
