package expo.modules.theme

import android.content.ComponentCallbacks
import android.content.Context
import android.content.res.Configuration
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

  @Volatile private var registered: Context? = null

  private val callbacks = object : ComponentCallbacks {
    private var colors = emptyList<Int>()

    override fun onConfigurationChanged(newConfig: Configuration) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
      val app = registered ?: return
      val current = app.systemColors()
      if (current != colors) {
        colors = current
        sendEvent("onChange")
      }
    }

    @Deprecated("Deprecated in Java")
    override fun onLowMemory() = Unit
  }

  override fun definition() = ModuleDefinition {
    Name("CarryallTheme")
    Events("onChange")

    OnCreate { registered = context.also { it.registerComponentCallbacks(callbacks) } }

    OnDestroy {
      registered?.unregisterComponentCallbacks(callbacks)
      registered = null
    }

    Function("dynamic") { Build.VERSION.SDK_INT >= Build.VERSION_CODES.S }

    Function("materialYou") { settings.getBoolean("materialYou", false) }

    Function("setMaterialYou") { on: Boolean ->
      settings.edit().putBoolean("materialYou", on).apply()
    }

    Function("machineOrder") { settings.getString("machineOrder", null) }

    Function("setMachineOrder") { order: String ->
      settings.edit().putString("machineOrder", order).apply()
    }

    Function("night") { context.nightMode() == Configuration.UI_MODE_NIGHT_YES }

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

private fun Context.nightMode() =
  resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK

@RequiresApi(Build.VERSION_CODES.S)
private val palettes = mapOf(
  "accent1" to android.R.color.system_accent1_600,
  "accent2" to android.R.color.system_accent2_600,
  "neutral1" to android.R.color.system_neutral1_600,
  "neutral2" to android.R.color.system_neutral2_600,
)

@RequiresApi(Build.VERSION_CODES.S)
private fun Context.systemColors() = palettes.values.map(::getColor) + nightMode()

@RequiresApi(Build.VERSION_CODES.S)
private fun Context.tone(palette: String, tone: Float): String {
  val source = palettes.getValue(palette)
  return "#%06x".format(getColorStateList(source).withLStar(tone).defaultColor and 0xFFFFFF)
}
