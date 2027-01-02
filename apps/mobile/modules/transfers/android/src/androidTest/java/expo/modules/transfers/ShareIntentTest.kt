package expo.modules.transfers

import android.content.ClipData
import android.content.ContentProvider
import android.content.ContentResolver
import android.content.ContentValues
import android.content.ContextWrapper
import android.content.Intent
import android.content.pm.ProviderInfo
import android.net.Uri
import android.os.Build
import android.os.ParcelFileDescriptor
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class ShareIntentTest {
  private val context = InstrumentationRegistry.getInstrumentation().targetContext
  @get:Rule val folder = TemporaryFolder(context.cacheDir)

  @Test fun textAndLinksTakePrecedenceOverPreviewThumbnails() {
    val intent = Intent(Intent.ACTION_SEND).apply {
      type = "text/plain"
      clipData = ClipData.newRawUri("preview", Uri.parse("content://preview/thumbnail"))
      putExtra(Intent.EXTRA_TEXT, "https://example.org/")
    }
    assertEquals("https://example.org/", context.sources(intent).single().url)
    intent.putExtra(Intent.EXTRA_TEXT, "ordinary text")
    assertEquals("text", context.sources(intent).single().kind)
    intent.action = Intent.ACTION_SEND_MULTIPLE
    intent.putCharSequenceArrayListExtra(Intent.EXTRA_TEXT, arrayListOf("one", "https://example.org/"))
    assertEquals(listOf("text", "link"), context.sources(intent).map { it.kind })
  }

  @Test fun readsStreamsAndClipFallbackWithoutProviderMetadata() {
    assumeTrue(Build.VERSION.SDK_INT >= 29)
    val provider = object : ContentProvider() {
      override fun onCreate() = true
      override fun getType(uri: Uri): String = throw UnsupportedOperationException()
      override fun query(uri: Uri, projection: Array<out String>?, selection: String?,
        selectionArgs: Array<out String>?, sortOrder: String?) = throw UnsupportedOperationException()
      override fun insert(uri: Uri, values: ContentValues?) = error("Unexpected insert")
      override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?) =
        error("Unexpected delete")
      override fun update(uri: Uri, values: ContentValues?, selection: String?,
        selectionArgs: Array<out String>?) = error("Unexpected update")
      override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        val file = folder.newFile().apply { writeText(requireNotNull(uri.lastPathSegment)) }
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
      }
    }
    provider.attachInfo(context, ProviderInfo().apply { authority = "files" })
    val resolver = ContentResolver.wrap(provider)
    val sharing = object : ContextWrapper(context) {
      override fun getContentResolver() = resolver
    }
    val intent = Intent(Intent.ACTION_SEND).apply {
      clipData = ClipData.newRawUri("clip", Uri.parse("content://files/clip"))
      putExtra(Intent.EXTRA_TEXT, "caption")
      putExtra(Intent.EXTRA_STREAM, Uri.parse("content://files/stream"))
    }
    val source = sharing.sources(intent).single()
    assertEquals("file", source.fileName)
    assertEquals("application/octet-stream", source.mediaType)
    assertEquals("stream", source.open().bufferedReader().use { it.readText() })
    intent.removeExtra(Intent.EXTRA_STREAM)
    intent.removeExtra(Intent.EXTRA_TEXT)
    assertEquals("clip", sharing.sources(intent).single().open().bufferedReader().use { it.readText() })
  }
}
