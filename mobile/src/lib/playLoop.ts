import type { AudioPlayer } from "expo-audio";

/** Expo players expose looping as a mutable native property. */
export function playLoop(player: AudioPlayer) {
  player.loop = true;
  void player.seekTo(0).catch(() => {});
  player.play();
}
