package expo.modules.theme

import android.content.ComponentCallbacks
import android.content.Context
import android.content.res.Configuration
import android.content.res.Resources
import android.os.Build
import android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
import androidx.annotation.RequiresApi
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class CarryallThemeModule : Module() {
  private val context
    get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()
  private val settings
    get() = context.getSharedPreferences("carryall_settings", Context.MODE_PRIVATE)

  private val callbacks = object : ComponentCallbacks {
    override fun onConfigurationChanged(newConfig: Configuration) = sendEvent("onChange")

    @Deprecated("Deprecated in Java")
    override fun onLowMemory() = Unit
  }

  override fun definition() = ModuleDefinition {
    Name("CarryallTheme")
    Events("onChange")

    OnCreate { context.registerComponentCallbacks(callbacks) }

    OnDestroy { appContext.reactContext?.applicationContext?.unregisterComponentCallbacks(callbacks) }

    Function("dynamic") { Build.VERSION.SDK_INT >= Build.VERSION_CODES.S }

    Function("materialYou") { settings.getBoolean("materialYou", false) }

    Function("setMaterialYou") { on: Boolean ->
      settings.edit().putBoolean("materialYou", on).apply()
    }

    Function("night") {
      val mode = Resources.getSystem().configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
      mode == Configuration.UI_MODE_NIGHT_YES
    }

    Function("tone") { palette: String, tone: Float ->
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        context.tone(palette, tone)
      } else {
        throw UnsupportedOperationException("System colors need Android 12")
      }
    }

    AsyncFunction("setLightNavigation") { light: Boolean ->
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        appContext.currentActivity?.window?.insetsController?.setSystemBarsAppearance(
          if (light) APPEARANCE_LIGHT_NAVIGATION_BARS else 0,
          APPEARANCE_LIGHT_NAVIGATION_BARS,
        )
      }
    }.runOnQueue(Queues.MAIN)
  }
}

@RequiresApi(Build.VERSION_CODES.S)
private fun Context.tone(palette: String, tone: Float): String {
  val source = when (palette) {
    "accent1" -> android.R.color.system_accent1_600
    "accent2" -> android.R.color.system_accent2_600
    "neutral1" -> android.R.color.system_neutral1_600
    "neutral2" -> android.R.color.system_neutral2_600
    else -> throw IllegalArgumentException("Unknown palette $palette")
  }
  return "#%06x".format(getColorStateList(source).withLStar(tone).defaultColor and 0xFFFFFF)
}
