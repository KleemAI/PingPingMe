package expo.modules.callnotify

import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService
import org.json.JSONObject

/**
 * Every push passes here first. An incoming call while the app isn't on screen is shown as a phone-style call
 * (CallNotifier); everything else goes on to expo-notifications as before. Expo push puts our `data` in "body" (JSON).
 */
class CallMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    val data = try {
      remoteMessage.data["body"]?.let { JSONObject(it) }
    } catch (e: Exception) {
      null
    }
    val type = data?.optString("type")
    if (data != null && data.optBoolean("localPreview") && (type == "pm" || type == "group")) {
      if (CallNotifier.foreground) return // the open chat or in-app banner handles this
      val body = runCatching { MessagePreview.read(applicationContext, data) }.getOrNull()
      if (CallNotifier.foreground) return
      // Reuse Expo's normal channel, tap routing and notification permissions.
      val fields = mapOf(
        "title" to data.optString("heading", "pingpingme"),
        "message" to (body ?: "New message"),
        "body" to JSONObject().put("type", type).put("id", data.optString("id")).toString(),
        "channelId" to "messages", "sound" to "default", "vibrate" to "true"
      )
      super.onMessageReceived(RemoteMessage.Builder("local").setData(fields).build())
      return
    }
    val callId = data?.optString("callId").orEmpty()
    if (data != null && type == "call" && callId.isNotEmpty() && !CallNotifier.foreground) {
      val ringMs = (data.optString("ring").toLongOrNull() ?: 45L) * 1000
      // how long it has rung already (the push's ttl drops older ones); a phone clock that is off counts as no delay
      var waited = System.currentTimeMillis() - remoteMessage.sentTime
      if (waited !in 0..ringMs) waited = 0
      val left = ringMs - waited
      if (left < 3_000) return // rang out while the phone was offline: the "Missed call" push follows
      val media = data.optString("media").ifEmpty { "audio" }
      val caller = data.optString("from").ifEmpty { remoteMessage.data["title"] ?: "Incoming call" }
      val text = if (media == "video") "Incoming video call" else "Incoming voice call"
      CallNotifier.show(applicationContext, callId, media, caller, text, left)
      return
    }
    // answered or declined on another phone of mine: stop the ring, show nothing
    if (type == "call_stop") {
      if (callId.isNotEmpty()) CallNotifier.cancel(applicationContext, callId)
      return
    }
    // the call stopped ringing (caller hung up, nobody answered): stop the ring, then show "Missed call" as usual
    if (type == "call_missed" && callId.isNotEmpty()) CallNotifier.cancel(applicationContext, callId)
    super.onMessageReceived(remoteMessage)
  }
}
