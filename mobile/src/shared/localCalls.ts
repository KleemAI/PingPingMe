// Keep encrypted Opus frames flowing through pauses. This avoids restarting
// playback from sparse silence packets at the beginning of each phrase.
export const callAudioPublishing = { dtx: false } as const;

// The development stack binds both signaling listeners to loopback only.
const localSignal = "wss://127.0.0.1:7443";
export function webSignal(url: string, origin: string, development: boolean) {
  if (development && url === localSignal && /^http:\/\/(127\.0\.0\.1|localhost):3000$/.test(origin)) {
    return "ws://127.0.0.1:47881";
  }
  return url;
}

// adb reverse transports TCP only. No public STUN is needed on this route.
const usbOptions = {
  websocketTimeout: 30000,
  peerConnectionTimeout: 45000,
  rtcConfig: { iceServers: [], tcpCandidatePolicy: "enabled" },
};

export function usbConnectOptions(url: string, development: boolean) {
  return development && url === localSignal ? usbOptions : undefined;
}

export function webConnectOptions(url: string, origin: string, development: boolean) {
  if (webSignal(url, origin, development) === url) return undefined;
  return { websocketTimeout: 30000, peerConnectionTimeout: 45000, rtcConfig: { iceServers: [] } };
}
