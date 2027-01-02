package expo.modules.transfers

import android.app.Activity
import android.app.Application
import android.content.Context
import android.os.Bundle
import expo.modules.core.interfaces.ApplicationLifecycleListener
import expo.modules.core.interfaces.Package

private object ScreenVisibility : Application.ActivityLifecycleCallbacks {
  override fun onActivityStarted(activity: Activity) {
    if (activity !is ShareActivity) shareReturn.shown(activity)
  }

  override fun onActivityStopped(activity: Activity) {
    shareReturn.hidden(activity, activity.isChangingConfigurations)
  }

  override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) = Unit
  override fun onActivityResumed(activity: Activity) = Unit
  override fun onActivityPaused(activity: Activity) = Unit
  override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit
  override fun onActivityDestroyed(activity: Activity) = Unit
}

class CarryallTransfersPackage : Package {
  override fun createApplicationLifecycleListeners(context: Context) =
    listOf(object : ApplicationLifecycleListener {
      override fun onCreate(application: Application) {
        application.registerActivityLifecycleCallbacks(ScreenVisibility)
      }
    })
}
