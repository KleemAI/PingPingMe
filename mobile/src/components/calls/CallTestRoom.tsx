import { T } from "@/components/ui";

/** Web: the LiveKit test room is phone-only (CallTestRoom.native.tsx); this keeps the web bundle free of LiveKit. */
export function CallTestRoom() {
  return <T muted style={{ padding: 14 }}>The call test runs in the phone app.</T>;
}
