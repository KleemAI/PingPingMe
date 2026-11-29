import { View } from "react-native";
import { T } from "@/components/ui";

/** Web: calls are phone-only (CallRoom.native.tsx); this keeps the web bundle free of LiveKit. */
export function CallRoom() {
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24 }}>
      <T muted>Calls work in the phone app</T>
    </View>
  );
}
