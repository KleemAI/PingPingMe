import { useEffect, useState } from "react";
import { StyleSheet } from "react-native";
import type { MediaStream } from "@livekit/react-native-webrtc";

// A local camera surface only. No microphone, room, or published track.
export function RingingPreview({ onFailure }: { onFailure: () => void }) {
  // Load only after the user requests Preview on a build with WebRTC.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { RTCView, mediaDevices } = require("@livekit/react-native-webrtc") as typeof import("@livekit/react-native-webrtc");
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let closed = false;
    let stream: MediaStream | undefined;
    void mediaDevices.getUserMedia({ audio: false, video: { facingMode: "user" } }).then(result => {
      if (closed) { result.release(); return; }
      stream = result;
      setUrl(result.toURL());
    }).catch(() => { if (!closed) onFailure(); });
    return () => { closed = true; stream?.release(); };
  }, [mediaDevices, onFailure]);
  return url ? <RTCView streamURL={url} mirror objectFit="cover" style={StyleSheet.absoluteFill} /> : null;
}
