package expo.modules.callnotify

import android.annotation.SuppressLint
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioPlaybackCaptureConfiguration
import android.media.AudioRecord
import android.media.projection.MediaProjection
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.Process
import com.facebook.react.bridge.ReactContext
import com.livekit.reactnative.LiveKitReactNative
import com.livekit.reactnative.audio.processing.AudioProcessorInterface
import io.livekit.reactnative.webrtc.ScreenCaptureController
import io.livekit.reactnative.webrtc.WebRTCModule
import livekit.org.webrtc.ScreenCapturerAndroid
import java.nio.ByteBuffer
import java.nio.ByteOrder

// Only while the user has opted in AND the OS-approved screen track is live.
// Never request a second projection or include our own process (remote voices).
object PlaybackMix : AudioProcessorInterface {
  @Volatile private var recorder: AudioRecord? = null
  @Volatile private var rate = 48000
  private var projection: MediaProjection? = null
  private val samples = ShortArray(480)
  private val ended = object : MediaProjection.Callback() {
    override fun onStop() { stop() }
  }

  // The pinned RN WebRTC SDK exposes the capturer but has no public track lookup
  // for its controller. Fail closed if the library's track registry changes.
  private fun controller(context: ReactContext, trackId: String): ScreenCaptureController? {
    val module = context.getNativeModule(WebRTCModule::class.java) ?: return null
    fun field(owner: Any, name: String) = owner.javaClass.getDeclaredField(name).apply {
      isAccessible = true
    }.get(owner)
    val registry = field(module, "getUserMediaImpl") ?: return null
    val tracks = field(registry, "tracks") as? Map<*, *> ?: return null
    val track = tracks[trackId] ?: return null
    return field(track, "videoCaptureController") as? ScreenCaptureController
  }

  @SuppressLint("MissingPermission")
  @Synchronized fun start(context: ReactContext, trackId: String): Boolean {
    if (Build.VERSION.SDK_INT < 29) return false
    stop()
    return try {
      val capturer = controller(context, trackId)?.videoCapturer as? ScreenCapturerAndroid ?: return false
      val source = capturer.mediaProjection ?: return false
      val audio = LiveKitReactNative.audioProcessingController
      if (audio.capturePostProcessor != null) return false
      val config = AudioPlaybackCaptureConfiguration.Builder(source)
        .addMatchingUsage(AudioAttributes.USAGE_MEDIA)
        .addMatchingUsage(AudioAttributes.USAGE_GAME)
        .excludeUid(Process.myUid()).build()
      val format = AudioFormat.Builder().setSampleRate(48000)
        .setEncoding(AudioFormat.ENCODING_PCM_16BIT).setChannelMask(AudioFormat.CHANNEL_IN_MONO).build()
      val input = AudioRecord.Builder().setAudioFormat(format)
        .setAudioPlaybackCaptureConfig(config).build()
      recorder = input
      projection = source
      source.registerCallback(ended, Handler(Looper.getMainLooper()))
      input.startRecording()
      check(input.recordingState == AudioRecord.RECORDSTATE_RECORDING)
      audio.capturePostProcessor = this
      true
    } catch (_: Exception) { stop(); false }
  }

  @Synchronized fun stop() {
    val input = recorder ?: return
    recorder = null
    runCatching { projection?.unregisterCallback(ended) }
    projection = null
    runCatching {
      val ctl = LiveKitReactNative.audioProcessingController
      if (ctl.capturePostProcessor === this) ctl.capturePostProcessor = null
    }
    runCatching { input.stop() }
    input.release()
  }
  override fun isEnabled() = recorder != null
  override fun getName() = "Call playback mix"
  override fun initializeAudioProcessing(sampleRateHz: Int, numChannels: Int) { rate = sampleRateHz }
  override fun resetAudioProcessing(newRate: Int) { rate = newRate }
  override fun processAudio(numBands: Int, numFrames: Int, buffer: ByteBuffer) {
    val input = recorder ?: return
    val frames = rate / 100
    if (frames !in 80..480 || buffer.capacity() < frames * 4) return
    val count = try { input.read(samples,0,480,AudioRecord.READ_NON_BLOCKING) } catch (_: Exception) { return }
    if (count <= 0 || recorder !== input) return
    // WebRTC's capture post-processor uses float samples in the signed 16-bit range.
    buffer.order(ByteOrder.nativeOrder())
    for (i in 0 until frames) {
      val index = i*480/frames
      if (index >= count) break
      val mixed = buffer.getFloat(i*4) + samples[index]*0.55f
      buffer.putFloat(i*4,mixed.coerceIn(-32768f,32767f))
    }
  }
}
