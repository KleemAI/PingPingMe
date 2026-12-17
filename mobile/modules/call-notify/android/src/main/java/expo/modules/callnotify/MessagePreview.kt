package expo.modules.callnotify

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.iwebpp.crypto.TweetNaclFast
import java.net.URL
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.net.ssl.HttpsURLConnection
import org.json.JSONObject

/** The notification service can run before the Expo development client starts JS. */
internal object MessagePreview {
  private const val ALIAS = "pingpingme.preview.v1"
  private const val STORE = "AndroidKeyStore"
  private const val AES = "AES/GCM/NoPadding"
  private fun store() = KeyStore.getInstance(STORE).apply { load(null) }
  private fun decode(value: String) = Base64.decode(value, Base64.NO_WRAP)
  private fun encode(bytes: ByteArray) = Base64.encodeToString(bytes, Base64.NO_WRAP)

  @Synchronized fun clear() {
    runCatching { store().deleteEntry(ALIAS) }
  }

  // Store only wrapped key material, bound to the logged-in device session.
  @Synchronized fun enable(ctx: Context, session: String, secret: String): Boolean {
    val key = store().getKey(ALIAS, null) as? SecretKey ?: KeyGenerator.getInstance("AES", STORE).run {
      init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
        .setKeySize(256).build())
      generateKey()
    }
    val cipher = Cipher.getInstance(AES)
    cipher.init(Cipher.ENCRYPT_MODE, key)
    cipher.updateAAD(session.toByteArray())
    val bytes = decode(secret)
    val wrapped = try { cipher.doFinal(bytes) } finally { bytes.fill(0) }
    return ctx.getSharedPreferences(CallNotifier.PREFS, Context.MODE_PRIVATE).edit()
      .putString("previewKey", encode(cipher.iv + wrapped)).commit()
  }

  fun read(ctx: Context, data: JSONObject): String? {
    val prefs = ctx.getSharedPreferences(CallNotifier.PREFS, Context.MODE_PRIVATE)
    val token = prefs.getString("token", null) ?: return null
    val server = prefs.getString("server", null)?.trimEnd('/') ?: return null
    val wrapped = decode(prefs.getString("previewKey", null) ?: return null)
    val id = data.getString("id")
    val type = data.getString("type")
    val at = data.getLong("at")
    if (!server.startsWith("https://") || !id.matches(Regex("[a-zA-Z0-9_-]{1,80}"))) return null
    val connection = URL("$server/api/v1/people/preview?type=$type&id=$id&at=$at").openConnection() as HttpsURLConnection
    val envelope = try {
      connection.instanceFollowRedirects = false
      connection.useCaches = false
      connection.connectTimeout = 2000
      connection.readTimeout = 2800
      connection.setRequestProperty("Authorization", "Bearer $token")
      if (connection.responseCode != 200) return null
      JSONObject(connection.inputStream.bufferedReader().use { it.readText() })
    } finally { connection.disconnect() }
    if (!envelope.has("box") || token != prefs.getString("token", null)) return null
    val key = store().getKey(ALIAS, null) as? SecretKey ?: return null
    val cipher = Cipher.getInstance(AES)
    cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, wrapped, 0, 12))
    cipher.updateAAD(envelope.getString("session").toByteArray())
    val secret = cipher.doFinal(wrapped, 12, wrapped.size - 12)
    val box = decode(envelope.getString("box"))
    val contentKey = try {
      TweetNaclFast.Box(decode(envelope.getString("fromKey")), secret)
        .open(box.copyOfRange(24, box.size), box.copyOfRange(0, 24)) ?: return null
    } finally { secret.fill(0) }
    val bytes = try {
      TweetNaclFast.SecretBox(contentKey).open(decode(envelope.getString("ct")), decode(envelope.getString("nonce"))) ?: return null
    } finally { contentKey.fill(0) }
    val body = try { JSONObject(String(bytes, Charsets.UTF_8)) } finally { bytes.fill(0) }
    val text = body.optString("text").replace(Regex("\\s+"), " ").trim()
    val preview = text.ifEmpty {
      when (body.optJSONArray("files")?.optJSONObject(0)?.optString("mime")?.substringBefore('/')) {
        "audio" -> "Voice message"
        "image" -> "Photo"
        "video" -> "Video"
        else -> "New attachment"
      }
    }
    if (token != prefs.getString("token", null)) return null
    return (envelope.optString("prefix") + preview).let { if (it.length > 150) it.take(147) + "…" else it }
  }
}
