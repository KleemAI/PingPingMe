import { NativeModules } from "react-native";

/**
 * LiveKit calls (WebRTC) need these globals before anything else loads (imported first in index.js).
 * App builds made before calls have no WebRTC native code: loading LiveKit there would stop the whole app,
 * so calls are simply unavailable on those builds.
 */
export const callsAvailable = NativeModules.LKRNWebRTCModule != null;

export function requireLiveKit(): typeof import("@livekit/react-native") {
  if (!callsAvailable) throw new Error("Calls require a build with WebRTC support.");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require("@livekit/react-native");
}

if (callsAvailable) requireLiveKit().registerGlobals();
