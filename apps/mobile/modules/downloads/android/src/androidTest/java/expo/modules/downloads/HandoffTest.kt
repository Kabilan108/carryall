package expo.modules.downloads

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.provider.Settings
import androidx.activity.result.ActivityResultRegistry
import androidx.activity.result.contract.ActivityResultContract
import androidx.core.app.ActivityOptionsCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.LifecycleRegistry
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.io.IOException
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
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
    for (name in listOf("app.apk", "a\\b.apk", "\u202Eapp.apk", "app.apk ")) {
      assertThrows(IllegalArgumentException::class.java) {
        request.copy(fileName = name).outgoing(context, file)
      }
    }
  }

  @Test fun sharesUnusualNamesAsSafeReadableOnes() {
    for ((name, safe) in mapOf(
      "..\\x.txt" to ".._x.txt",
      "photo\u202Egpj.txt" to "photo_gpj.txt",
      "  " to "download",
      "%2e%2e #?.txt" to "%2e%2e #?.txt",
    )) {
      val unusual = request.copy(fileName = name)
      val file = folder.newFile(unusual.localName).apply { writeText("abc") }
      for (intent in listOf(
        unusual.outgoing(context, file),
        unusual.copy(mode = "share").outgoing(context, file),
      )) {
        val uri = requireNotNull(intent.clipData?.getItemAt(0)?.uri)
        assertEquals(safe, uri.lastPathSegment)
        assertEquals(safe, intent.clipData?.description?.label)
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null).use {
          requireNotNull(it)
          assertTrue(it.moveToFirst())
          assertEquals(safe, it.getString(0))
        }
        assertEquals("abc", context.contentResolver.openInputStream(uri)?.bufferedReader()?.use { it.readText() })
      }
    }
  }

  @Test fun handsOnlyCheckedPackagesToTheInstaller() {
    val apk = File(context.applicationInfo.sourceDir).copyTo(folder.newFile("carryall-12.apk"), true)
    val own = context.installedPackage()
    assertEquals(context.packageName, own.name)
    assertTrue(own.signers.isNotEmpty())
    val older = own.copy(versionCode = own.versionCode - 1)
    val open = request.copy(fileName = "app.apk")
    val update = open.copy(mode = "update", versionCode = own.versionCode.toDouble())

    for (intent in listOf(
      update.installer(context, apk, older),
      open.installer(context, apk, own.copy(name = "org.example.app")),
    )) {
      assertEquals(Intent.ACTION_VIEW, intent.action)
      assertEquals("application/vnd.android.package-archive", intent.type)
      assertEquals("${context.packageName}.downloads", intent.data?.authority)
      assertEquals(Intent.FLAG_GRANT_READ_URI_PERMISSION, intent.flags)
      assertEquals(intent.data, intent.clipData?.getItemAt(0)?.uri)
      assertEquals(1, intent.clipData?.itemCount)
    }
    val unusual = open.copy(fileName = "a\\\u202Eb.apk")
    val install = unusual.installer(context, apk, own.copy(name = "org.example.app"))
    assertEquals("a__b.apk", install.clipData?.description?.label)
    assertThrows(InvalidPackage::class.java) { unusual.installer(context, apk, older) }

    for (installed in listOf(
      own,
      older.copy(name = "org.example.app"),
      older.copy(signers = setOf("bb")),
    )) {
      assertThrows(InvalidPackage::class.java) { update.installer(context, apk, installed) }
    }
    assertThrows(InvalidPackage::class.java) { open.installer(context, apk, older) }

    val broken = folder.newFile("broken.apk").apply { writeText("abc") }
    for (packageRequest in listOf(open, update)) {
      assertThrows(InvalidPackage::class.java) { packageRequest.installer(context, broken, older) }
    }
  }

  @Test fun opensTheInstallSettingsForThisAppOnly() {
    val settings = context.installSettings()
    assertEquals(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, settings.action)
    assertEquals(Uri.parse("package:${context.packageName}"), settings.data)
    assertEquals(0, settings.flags)
  }

  private class Host : LifecycleOwner {
    override val lifecycle = LifecycleRegistry(this).apply {
      currentState = Lifecycle.State.RESUMED
    }
  }

  private inner class Picker : ActivityResultRegistry() {
    lateinit var intent: Intent
    var code = 0
    override fun <I, O> onLaunch(
      requestCode: Int,
      contract: ActivityResultContract<I, O>,
      input: I,
      options: ActivityOptionsCompat?,
    ) {
      code = requestCode
      intent = contract.createIntent(context, input)
    }
  }

  @Test fun destroyingThePickerHostReleasesTheWaitAndIgnoresLateResults() {
    InstrumentationRegistry.getInstrumentation().runOnMainSync {
      runBlocking {
        withTimeout(5000) {
          val picker = Picker()
          val firstHost = Host()
          val first = async(start = CoroutineStart.UNDISPATCHED) {
            request.pickDocument(picker, firstHost.lifecycle)
          }
          val oldCode = picker.code
          firstHost.lifecycle.currentState = Lifecycle.State.DESTROYED
          assertNull(first.await())

          val host = Host()
          val next = async(start = CoroutineStart.UNDISPATCHED) {
            request.pickDocument(picker, host.lifecycle)
          }
          val old = Uri.parse("content://example/document/old")
          picker.dispatchResult(oldCode, Activity.RESULT_OK, Intent().setData(old))
          assertFalse(next.isCompleted)
          val uri = Uri.parse("content://example/document/new")
          picker.dispatchResult(picker.code, Activity.RESULT_OK, Intent().setData(uri))
          assertEquals(uri, next.await())
          assertEquals(0, host.lifecycle.observerCount)
        }
      }
    }
  }

  @Test fun asksWhereToSaveTheArchiveAndRejectsInvalidResults() {
    InstrumentationRegistry.getInstrumentation().runOnMainSync {
      runBlocking {
        withTimeout(5000) {
          val picker = Picker()
          val host = Host()
          val archive = request.copy(fileName = "notes.tar.zst", mediaType = "application/zstd")
          val cancelled = async(start = CoroutineStart.UNDISPATCHED) {
            archive.pickDocument(picker, host.lifecycle)
          }
          assertEquals(Intent.ACTION_CREATE_DOCUMENT, picker.intent.action)
          assertTrue(picker.intent.hasCategory(Intent.CATEGORY_OPENABLE))
          assertEquals(archive.mediaType, picker.intent.type)
          assertEquals(archive.fileName, picker.intent.getStringExtra(Intent.EXTRA_TITLE))
          picker.dispatchResult(picker.code, Activity.RESULT_CANCELED, null)
          assertNull(cancelled.await())

          for ((name, safe) in mapOf("a\\b\u202E.txt" to "a_b_.txt", "  " to "download")) {
            val unusual = async(start = CoroutineStart.UNDISPATCHED) {
              request.copy(fileName = name).pickDocument(picker, host.lifecycle)
            }
            assertEquals(safe, picker.intent.getStringExtra(Intent.EXTRA_TITLE))
            picker.dispatchResult(picker.code, Activity.RESULT_CANCELED, null)
            assertNull(unusual.await())
          }

          val invalid = async(start = CoroutineStart.UNDISPATCHED) {
            runCatching { archive.pickDocument(picker, host.lifecycle) }
          }
          val result = Intent().setData(Uri.fromFile(folder.newFile()))
          picker.dispatchResult(picker.code, Activity.RESULT_OK, result)
          assertTrue(invalid.await().exceptionOrNull() is IOException)
          assertEquals(0, host.lifecycle.observerCount)
        }
      }
    }
  }
}
