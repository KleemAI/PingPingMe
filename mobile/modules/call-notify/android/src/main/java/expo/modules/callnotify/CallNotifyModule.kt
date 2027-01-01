package expo.modules.callnotify

import androidx.activity.ComponentActivity
import androidx.core.app.PictureInPictureModeChangedInfo
import androidx.core.util.Consumer
import android.app.PictureInPictureParams
import android.util.Rational
import expo.modules.kotlin.functions.Queues
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

class CallNotifyModule : Module() {
  private val ctx get() = requireNotNull(appContext.reactContext).applicationContext

  private var pipHost: ComponentActivity? = null
  private val pipChanged = Consumer<PictureInPictureModeChangedInfo> {
    sendEvent("onFloatingVideo", mapOf("active" to it.isInPictureInPictureMode))
  }

  @androidx.annotation.RequiresApi(26)
  private fun pipParams(enabled: Boolean): PictureInPictureParams {
    val builder = PictureInPictureParams.Builder().setAspectRatio(Rational(3, 4))
    if (Build.VERSION.SDK_INT >= 31) builder.setAutoEnterEnabled(enabled)
    return builder.build()
  }

  private fun detachPip() {
    val host = pipHost ?: return
    pipHost = null
    CallActivityListener.onLeave = null
    host.removeOnPictureInPictureModeChangedListener(pipChanged)
    if (Build.VERSION.SDK_INT >= 31) runCatching { host.setPictureInPictureParams(pipParams(false)) }
  }

  override fun definition() = ModuleDefinition {
    Name("CallNotify")
    Events("onCallAction", "onFloatingVideo")

    OnCreate {
      CallActivityListener.onAction = { sendEvent("onCallAction", mapOf<String, Any>()) }
    }
    AsyncFunction("setAutoFloatingVideo") { enabled: Boolean ->
      detachPip()
      val host = appContext.currentActivity as? ComponentActivity
      if (enabled && host != null && Build.VERSION.SDK_INT >= 26) {
        pipHost = host
        host.addOnPictureInPictureModeChangedListener(pipChanged)
        if (Build.VERSION.SDK_INT >= 31) {
          runCatching { host.setPictureInPictureParams(pipParams(true)) }
        } else {
          CallActivityListener.onLeave = { activity ->
            if (activity === pipHost) runCatching {
              activity.enterPictureInPictureMode(pipParams(true))
            }
          }
        }
      }
      Unit
    }.runOnQueue(Queues.MAIN)
    AsyncFunction("enterFloatingVideo") {
      if (Build.VERSION.SDK_INT < 26) false else runCatching {
        val params = pipParams(pipHost != null)
        appContext.currentActivity?.enterPictureInPictureMode(params) == true
      }.getOrDefault(false)
    }.runOnQueue(Queues.MAIN)
    Function("isFloatingVideo") {
      Build.VERSION.SDK_INT >= 26 && appContext.currentActivity?.isInPictureInPictureMode == true
    }
    AsyncFunction("startPlaybackMix") { id: String -> (appContext.reactContext as? com.facebook.react.bridge.ReactContext)?.let { PlaybackMix.start(it, id) } ?: false }
    Function("stopPlaybackMix") { PlaybackMix.stop() }
    OnDestroy {
      pipHost?.runOnUiThread { detachPip() }
      PlaybackMix.stop()
      CallActivityListener.onAction = null
    }

    /** The signed-in server and token (null on sign-out), so "Decline" works with the app closed. */
    AsyncFunction("enableMessagePreview") { session: String, secret: String ->
      MessagePreview.enable(ctx, session, secret)
    }

    Function("setSession") { server: String?, token: String? ->
      CallNotifier.setSession(ctx, server, token)
      Unit
    }

    /** Stop a call's ring and take its notification away. */
    Function("cancel") { callId: String ->
      CallNotifier.cancel(ctx, callId)
      Unit
    }

    /** Ring with the phone-style notification (the app went to the background while its own screen rang). */
    Function("show") { callId: String, media: String, caller: String, ringLeftMs: Double ->
      val left = ringLeftMs.toLong()
      if (left >= 3_000) CallNotifier.show(ctx, callId, media, caller, if (media == "video") "Incoming video call" else "Incoming voice call", left)
      Unit
    }

    /** { action: "open" | "answer", callId, media } once, or null. */
    Function("takePendingAction") {
      val b = CallActivityListener.pending
      CallActivityListener.pending = null
      if (b == null) null
      else mapOf("action" to b.getString("action"), "callId" to b.getString("callId"), "media" to b.getString("media"))
    }

    /** The call is over: the app no longer shows over the lock screen. */
    Function("clearLockScreen") {
      CallActivityListener.currentActivity()?.let { a -> a.runOnUiThread { CallActivityListener.showOverLock(a, false) } }
      Unit
    }

    /** Android 14+: may the app open full screen for a call on a locked phone? */
    Function("canFullScreen") {
      CallNotifier.canFullScreen(ctx)
    }

    Function("checkFullScreenSetup") {
      val context = ctx
      // Keep the decision across updates, without restoring it after a reinstall.
      val completed = File(context.noBackupFilesDir, "full-screen-call-setup-completed")
      val pending = File(context.noBackupFilesDir, "full-screen-call-setup-pending")
      when {
        completed.exists() -> "ready"
        CallNotifier.canFullScreen(context) -> {
          completed.createNewFile()
          pending.delete()
          "ready"
        }
        pending.exists() -> "required"
        else -> {
          @Suppress("DEPRECATION")
          val installed = context.packageManager.getPackageInfo(context.packageName, 0)
          if (installed.lastUpdateTime > installed.firstInstallTime) {
            completed.createNewFile()
            "ready"
          } else {
            pending.createNewFile()
            "required"
          }
        }
      }
    }

    Function("openFullScreenSettings") {
      val i = if (Build.VERSION.SDK_INT >= 34) Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:${ctx.packageName}"))
      else Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, ctx.packageName)
      i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      try { ctx.startActivity(i); true } catch (e: Exception) { false }
    }
  }
}
