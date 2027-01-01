package expo.modules.callnotify

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener
import java.lang.ref.WeakReference

class CallNotifyPackage : Package {
  override fun createReactActivityLifecycleListeners(activityContext: Context?): List<ReactActivityLifecycleListener> =
    listOf(CallActivityListener)
}

/**
 * The app opened from a call notification (tap, "Answer", or full screen on a locked phone): show it over the lock
 * screen, and keep what to do for the JS side (CallNotifyModule.takePendingAction).
 */
object CallActivityListener : ReactActivityLifecycleListener {
  var onLeave: ((Activity) -> Unit)? = null
  override fun onUserLeaveHint(activity: Activity) {
    onLeave?.invoke(activity)
  }
  private var activity: WeakReference<Activity>? = null
  @Volatile var pending: Bundle? = null
  /** Set by the module while JS is running: tells it a new action is waiting. */
  @Volatile var onAction: (() -> Unit)? = null

  fun currentActivity(): Activity? = activity?.get()

  private var appContext: Context? = null

  private fun take(a: Activity?, intent: Intent?): Boolean {
    val action = intent?.getStringExtra(CallNotifier.EXTRA_ACTION) ?: return false
    val callId = intent.getStringExtra(CallNotifier.EXTRA_ID) ?: return false
    // the task's first intent comes back when Android re-creates the app later (Recents, launcher): not a new tap
    val at = intent.getLongExtra(CallNotifier.EXTRA_AT, 0L)
    val age = System.currentTimeMillis() - at
    if ((intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0 || at == 0L || age !in 0..CallNotifier.MAX_RING_MS) {
      intent.removeExtra(CallNotifier.EXTRA_ACTION)
      return false
    }
    // answered: the ringtone stops now, not once the app has loaded
    if (action == "answer") (a?.applicationContext ?: appContext)?.let { CallNotifier.cancel(it, callId) }
    pending = Bundle().apply {
      putString("action", action)
      putString("callId", callId)
      putString("media", intent.getStringExtra(CallNotifier.EXTRA_MEDIA) ?: "audio")
    }
    intent.removeExtra(CallNotifier.EXTRA_ACTION) // a later re-create of the screen mustn't answer again
    a?.let { showOverLock(it, true) }
    onAction?.invoke()
    return true
  }

  fun showOverLock(a: Activity, on: Boolean) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
      a.setShowWhenLocked(on)
      a.setTurnScreenOn(on)
    }
  }

  override fun onCreate(activity: Activity, savedInstanceState: Bundle?) {
    this.activity = WeakReference(activity)
    appContext = activity.applicationContext
    take(activity, activity.intent)
  }

  override fun onResume(activity: Activity) {
    this.activity = WeakReference(activity)
    CallNotifier.foreground = true
  }

  override fun onPause(activity: Activity) {
    CallNotifier.foreground = false
  }

  override fun onNewIntent(intent: Intent): Boolean {
    take(currentActivity(), intent)
    return false // React Native and expo-router still see the intent
  }
}
