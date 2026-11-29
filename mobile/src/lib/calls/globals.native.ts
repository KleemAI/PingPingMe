import { NativeModules } from "react-native";

/**
 * LiveKit calls (WebRTC) need these globals before anything else loads (imported first in index.js).
 * App builds made before calls have no WebRTC native code: loading LiveKit there would stop the whole app,
 * so calls are simply unavailable on those builds.
 */
export const callsAvailable = NativeModules.LKRNWebRTCModule != null;

if (callsAvailable) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require("@livekit/react-native").registerGlobals();
}
