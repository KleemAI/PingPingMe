package expo.modules.callnotify

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/**
 * An incoming call shown like a phone call (WhatsApp style): a "call" notification with Decline / Answer buttons that
 * keeps ringing (FLAG_INSISTENT) and, on a locked or idle phone, opens the app full screen over the lock screen.
 */
object CallNotifier {
  private const val TAG = "CallNotify"
  /** Android keeps a channel's sound once made: a change of sound needs a new id. */
  const val CHANNEL = "calls_ring_v1"
  const val EXTRA_ACTION = "bm_call_action"
  const val EXTRA_ID = "bm_call_id"
  const val EXTRA_MEDIA = "bm_call_media"
  /** When the notification was posted: an action replayed long after (task re-created from Recents) is ignored. */
  const val EXTRA_AT = "bm_call_at"
  const val MAX_RING_MS = 120_000L
  const val ACTION_DECLINE = "expo.modules.callnotify.DECLINE"
  private const val NOTIFY_TAG = "bm_call"
  internal const val PREFS = "bm_call_notify"

  /** The app is on screen: its own incoming-call overlay rings, so no notification is needed. */
  @Volatile var foreground = false

  private fun notifId(callId: String) = callId.hashCode()

  private fun ringtone(ctx: Context): Uri {
    val res = ctx.resources.getIdentifier("ringtone", "raw", ctx.packageName)
    return if (res != 0) Uri.parse("android.resource://${ctx.packageName}/$res")
    else RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
  }

  private fun ensureChannel(ctx: Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val nm = ctx.getSystemService(NotificationManager::class.java) ?: return
    if (nm.getNotificationChannel(CHANNEL) != null) return
    val ch = NotificationChannel(CHANNEL, "Incoming calls", NotificationManager.IMPORTANCE_HIGH).apply {
      description = "Voice and video calls ring like a phone call"
      setSound(ringtone(ctx), AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
        .build())
      enableVibration(true)
      vibrationPattern = longArrayOf(0, 1000, 800, 1000, 800, 1000)
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    }
    nm.createNotificationChannel(ch)
  }

  private fun smallIcon(ctx: Context): Int {
    val res = ctx.resources.getIdentifier("notification_icon", "drawable", ctx.packageName)
    return if (res != 0) res else ctx.applicationInfo.icon
  }

  /** Opens the app (the same task, no second copy) with what to do about the call. */
  private fun openApp(ctx: Context, callId: String, media: String, action: String, req: Int): PendingIntent? {
    val launch = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName) ?: return null
    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    launch.putExtra(EXTRA_ACTION, action)
    launch.putExtra(EXTRA_ID, callId)
    launch.putExtra(EXTRA_MEDIA, media)
    launch.putExtra(EXTRA_AT, System.currentTimeMillis())
    return PendingIntent.getActivity(ctx, notifId(callId) * 4 + req, launch,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
  }

  fun show(ctx: Context, callId: String, media: String, caller: String, text: String, ringMs: Long) {
    // a phone that refuses the call style gets the same notification with plain Decline / Answer buttons
    if (!post(ctx, callId, media, caller, text, ringMs, callStyle = true)) post(ctx, callId, media, caller, text, ringMs, callStyle = false)
  }

  private fun post(ctx: Context, callId: String, media: String, caller: String, text: String, ringMs: Long, callStyle: Boolean): Boolean {
    try {
      ensureChannel(ctx)
      val open = openApp(ctx, callId, media, "open", 1) ?: return true
      val answer = openApp(ctx, callId, media, "answer", 2) ?: return true
      val decline = PendingIntent.getBroadcast(ctx, notifId(callId) * 4 + 3,
        Intent(ctx, CallActionReceiver::class.java).setAction(ACTION_DECLINE).putExtra(EXTRA_ID, callId),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
      val person = Person.Builder().setName(caller).setImportant(true).build()
      val b = NotificationCompat.Builder(ctx, CHANNEL)
        .setSmallIcon(smallIcon(ctx))
        .setColor(0xFF16A34A.toInt())
        .setContentTitle(caller)
        .setContentText(text)
        .setCategory(NotificationCompat.CATEGORY_CALL)
        .setPriority(NotificationCompat.PRIORITY_MAX)
        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
        .setOngoing(true)
        .setAutoCancel(false)
        .setSound(ringtone(ctx)) // phones before Android 8 (no channels)
        .setVibrate(longArrayOf(0, 1000, 800, 1000, 800, 1000))
        .setContentIntent(open)
        .setFullScreenIntent(open, true)
        .setTimeoutAfter(ringMs.coerceIn(5_000, MAX_RING_MS))
        .addPerson(person)
      if (callStyle) b.setStyle(NotificationCompat.CallStyle.forIncomingCall(person, decline, answer).setIsVideo(media == "video"))
      else b.addAction(0, "Decline", decline).addAction(0, "Answer", answer)
      val n = b.build()
      n.flags = n.flags or Notification.FLAG_INSISTENT // the ringtone repeats until answered, declined or timed out
      NotificationManagerCompat.from(ctx).notify(NOTIFY_TAG, notifId(callId), n)
      return true
    } catch (e: SecurityException) {
      Log.w(TAG, "notifications not allowed: ${e.message}")
      return true
    } catch (e: Exception) {
      Log.w(TAG, "could not show the call (call style $callStyle): ${e.message}")
      return false
    }
  }

  fun cancel(ctx: Context, callId: String) {
    NotificationManagerCompat.from(ctx).cancel(NOTIFY_TAG, notifId(callId))
  }

  fun canFullScreen(ctx: Context): Boolean {
    if (Build.VERSION.SDK_INT < 34) return true
    return ctx.getSystemService(NotificationManager::class.java)?.canUseFullScreenIntent() ?: true
  }

  // ---- the signed-in session, so "Decline" works without opening the app (app-private storage)

  fun setSession(ctx: Context, server: String?, token: String?) {
    val p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
    if (server.isNullOrBlank() || token.isNullOrBlank()) { p.clear(); MessagePreview.clear() } else p.putString("server", server).putString("token", token)
    p.apply()
  }

  /** POST /calls/:id/decline: the caller hears "declined" at once instead of ringing out. */
  fun declineOnServer(ctx: Context, callId: String) {
    val p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val server = p.getString("server", null) ?: return
    val token = p.getString("token", null) ?: return
    var conn: HttpURLConnection? = null
    try {
      val url = URL("${server.trimEnd('/')}/api/v1/calls/${URLEncoder.encode(callId, "UTF-8")}/decline")
      conn = (url.openConnection() as HttpURLConnection).apply {
        requestMethod = "POST"
        connectTimeout = 8_000
        readTimeout = 8_000
        doOutput = true
        setRequestProperty("content-type", "application/json")
        setRequestProperty("Authorization", "Bearer $token")
      }
      conn.outputStream.use { it.write("{}".toByteArray()) }
      val code = conn.responseCode
      if (code >= 400) Log.w(TAG, "decline: server said $code")
    } catch (e: Exception) {
      Log.w(TAG, "decline failed: ${e.message}")
    } finally {
      conn?.disconnect()
    }
  }
}
