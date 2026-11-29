package expo.modules.callnotify

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** "Decline" on the call notification: stops the ring and tells the server, without opening the app. */
class CallActionReceiver : BroadcastReceiver() {
  override fun onReceive(ctx: Context, intent: Intent) {
    if (intent.action != CallNotifier.ACTION_DECLINE) return
    val callId = intent.getStringExtra(CallNotifier.EXTRA_ID) ?: return
    CallNotifier.cancel(ctx, callId)
    val pending = goAsync()
    Thread {
      try { CallNotifier.declineOnServer(ctx.applicationContext, callId) } finally { pending.finish() }
    }.start()
  }
}
