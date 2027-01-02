package expo.modules.downloads

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class InstallerTest {
  private val installed = AppPackage("dev.kabilan.carryall", 11, setOf("aa"))
  private val newer = installed.copy(versionCode = 12)
  private val update = DownloadRequest(
    1, "update", "https://carryall.example", "/f/ba7816bf8f01cfea/carryall-12.apk",
    "carryall-12.apk", "application/vnd.android.package-archive",
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", 3.0, 12.0
  )
  private val open = update.copy(mode = "open", versionCode = null)

  @Test fun checksInstallPermissionOnlyForInstallerActions() {
    assertTrue(update.installing)
    assertTrue(open.installing)
    assertFalse(open.copy(mode = "save").installing)
    assertFalse(open.copy(mode = "share").installing)
    assertFalse(open.copy(fileName = "photo.jpg", mediaType = "image/jpeg").installing)
  }

  @Test fun acceptsOnlyTheClaimedNewerBuildWithTheSameSigners() {
    for (request in listOf(update, open)) {
      assertTrue(request.mayInstall(newer, installed))
      assertFalse(request.mayInstall(newer.copy(versionCode = 13), installed))
      assertFalse(request.mayInstall(newer.copy(versionCode = 12L + (1L shl 32)), installed))
      assertFalse(request.mayInstall(newer, installed.copy(versionCode = 12)))
      assertFalse(request.mayInstall(newer, installed.copy(versionCode = 13)))
      for (signers in listOf(emptySet(), setOf("bb"), setOf("aa", "bb"))) {
        assertFalse(request.mayInstall(newer.copy(signers = signers), installed))
      }
      assertFalse(
        request.mayInstall(newer.copy(signers = emptySet()), installed.copy(signers = emptySet()))
      )
    }
  }

  @Test fun refusesAnotherPackageAsAnUpdateButLetsTheUserOpenIt() {
    for (name in listOf("dev.kabilan.carryall.preview", "org.example.app")) {
      val other = AppPackage(name, 1, setOf("bb"))
      assertFalse(update.mayInstall(other.copy(versionCode = 12, signers = setOf("aa")), installed))
      assertFalse(open.mayInstall(other.copy(signers = emptySet()), installed))
      assertTrue(open.mayInstall(other, installed))
      assertTrue(open.copy(fileName = "app.apk").mayInstall(other, installed))
    }
  }

  @Test fun testAppsCannotOpenTheLiveInstallerEvenUnderAnotherFilename() {
    for (suffix in listOf("preview", "dev")) {
      val testApp = installed.copy(name = "${installed.name}.$suffix")
      assertFalse(open.mayInstall(newer, testApp))
      assertFalse(open.copy(fileName = "example.apk").mayInstall(newer, testApp))
      assertFalse(update.mayInstall(newer, testApp))
      assertTrue(open.mayInstall(newer.copy(name = "org.example.app"), testApp))
      assertTrue(update.mayInstall(testApp.copy(versionCode = 12), testApp))
    }
  }

  @Test fun opensItsOwnPackageOnlyUnderTheCanonicalName() {
    for (name in listOf(
      "carryall.apk", "carryall-.apk", "carryall-0.apk", "carryall-012.apk", "carryall-+12.apk",
      "carryall-12.0.apk", "carryall-12.APK", "Carryall-12.apk", "carryall-12.apk ", "my-carryall-12.apk",
      "carryall-12 (1).apk", "carryall-\u0661\u0662.apk", "carryall-4294967308.apk", "carryall-11.apk",
      "\\carryall-12.apk", "\u202Ecarryall-12.apk", "carryall-12\u2069.apk", "carryall-12.apk\u202E", " ",
    )) {
      assertFalse(name, open.copy(fileName = name).mayInstall(newer, installed))
    }
  }
}
