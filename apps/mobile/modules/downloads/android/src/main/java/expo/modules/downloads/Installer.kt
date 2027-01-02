package expo.modules.downloads

import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.pm.PackageInfoCompat
import java.io.File

private const val APK_TYPE = "application/vnd.android.package-archive"

@Suppress("DEPRECATION")
private const val SIGNERS = PackageManager.GET_SIGNATURES or PackageManager.GET_SIGNING_CERTIFICATES

internal data class AppPackage(val name: String, val versionCode: Long, val signers: Set<String>)

internal val DownloadRequest.installing: Boolean
  get() = isPackage && (mode == "open" || mode == "update")

internal fun DownloadRequest.mayInstall(candidate: AppPackage, installed: AppPackage): Boolean {
  if (candidate.signers.isEmpty()) return false
  if (mode == "open" && candidate.name != installed.name) {
    return candidate.name != "dev.kabilan.carryall"
  }
  val claimed = if (mode == "update") {
    versionCode?.toLong()
  } else {
    Regex("""carryall-([1-9][0-9]*)\.apk""").matchEntire(fileName)?.groupValues?.get(1)?.toIntOrNull()?.toLong()
  }
  return candidate.name == installed.name &&
    candidate.versionCode == claimed &&
    candidate.versionCode > installed.versionCode &&
    candidate.signers == installed.signers
}

internal fun DownloadRequest.installer(
  context: Context,
  file: File,
  installed: AppPackage = context.installedPackage(),
): Intent {
  require(installing)
  val candidate = context.packageManager.getPackageArchiveInfo(file.path, SIGNERS)?.toAppPackage()
  if (candidate == null || !mayInstall(candidate, installed)) throw InvalidPackage()
  val uri = context.outgoingUri(file)
  return Intent(Intent.ACTION_VIEW).setDataAndType(uri, APK_TYPE).grantRead(localName, uri)
}

internal fun Context.installedPackage(): AppPackage =
  packageManager.getPackageInfo(packageName, SIGNERS).toAppPackage()

private fun PackageInfo.toAppPackage(): AppPackage {
  @Suppress("DEPRECATION")
  val certificates = if (Build.VERSION.SDK_INT >= 28) signingInfo?.apkContentsSigners else signatures
  return AppPackage(
    packageName,
    PackageInfoCompat.getLongVersionCode(this),
    certificates.orEmpty().map { it.toCharsString() }.toSet(),
  )
}

internal fun Context.mayRequestInstalls(): Boolean =
  Build.VERSION.SDK_INT < 26 || packageManager.canRequestPackageInstalls()

internal fun Context.installSettings(): Intent =
  Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName"))
