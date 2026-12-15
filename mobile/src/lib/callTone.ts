import { createAudioPlayer } from "expo-audio";

// Own a player only for the ringing interval. A paused, looping player can
// otherwise outlive the alert when Android changes audio focus.
export function startCallTone(asset: number, repeat = true) {
  try {
    const player = createAudioPlayer(asset);
    const stop = () => {
      try { player.muted = true; } catch {}
      try { player.pause(); } catch {}
      try { player.remove(); } catch {}
    };
    try {
      player.loop = repeat;
      player.play();
      return stop;
    } catch { stop(); }
  } catch { /* Keep call controls usable when playback is unavailable. */ }
}
