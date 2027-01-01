package expo.modules.downloads

import android.app.Activity
import android.content.Intent
import android.net.Uri
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class HandoffTest {
  private val context = InstrumentationRegistry.getInstrumentation().targetContext
  private val root = File(context.cacheDir, "carryall-outgoing").apply { mkdirs() }
  @get:Rule val folder = TemporaryFolder(root)
  private val request = DownloadRequest(
    1, "open", "https://carryall.example", "/f/ba7816bf8f01cfea/note.txt",
    "note.txt", "text/plain",
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", 3.0
  )

  @Test fun grantsReadAccessToOneOutgoingFileOnly() {
    val file = folder.newFile(request.fileName).apply { writeText("abc") }
    val view = request.outgoing(context, file)
    val uri = requireNotNull(view.data)
    val authority = "${context.packageName}.downloads"
    assertEquals(Intent.ACTION_VIEW, view.action)
    assertEquals("content", uri.scheme)
    assertEquals(authority, uri.authority)
    val provider = requireNotNull(context.packageManager.resolveContentProvider(authority, 0))
    assertFalse(provider.exported)
    assertTrue(provider.grantUriPermissions)
    val share = request.copy(mode = "share").outgoing(context, file)
    assertEquals(Intent.ACTION_SEND, share.action)
    assertEquals(uri, share.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
    for (intent in listOf(view, share)) {
      assertEquals(Intent.FLAG_GRANT_READ_URI_PERMISSION, intent.flags)
      assertEquals(request.mediaType, intent.type)
      assertEquals(1, intent.clipData?.itemCount)
      assertEquals(uri, intent.clipData?.getItemAt(0)?.uri)
    }
    val resolver = context.contentResolver
    assertEquals("abc", resolver.openInputStream(uri)?.bufferedReader()?.use { it.readText() })
    assertThrows(SecurityException::class.java) { resolver.openOutputStream(uri, "wt")?.close() }
    assertThrows(SecurityException::class.java) { resolver.delete(uri, null, null) }
    assertThrows(IllegalArgumentException::class.java) {
      request.outgoing(context, File(context.cacheDir, "carryall-incoming/secret.part"))
    }
    assertThrows(IllegalArgumentException::class.java) {
      request.copy(fileName = "app.apk").outgoing(context, file)
    }
  }

  @Test fun asksWhereToSaveTheArchiveAndIgnoresCancelledOrFileResults() {
    val archive = Destination("notes.tar.zst", "application/zstd")
    val picker = CreateDocument.createIntent(context, archive)
    assertEquals(Intent.ACTION_CREATE_DOCUMENT, picker.action)
    assertTrue(picker.hasCategory(Intent.CATEGORY_OPENABLE))
    assertEquals(archive.type, picker.type)
    assertEquals(archive.name, picker.getStringExtra(Intent.EXTRA_TITLE))
    val uri = Uri.parse("content://example/document/123")
    val result = Intent().setData(uri)
    assertEquals(uri, CreateDocument.parseResult(archive, Activity.RESULT_OK, result))
    assertNull(CreateDocument.parseResult(archive, Activity.RESULT_CANCELED, result))
    result.data = Uri.fromFile(folder.newFile())
    assertNull(CreateDocument.parseResult(archive, Activity.RESULT_OK, result))
  }
}
