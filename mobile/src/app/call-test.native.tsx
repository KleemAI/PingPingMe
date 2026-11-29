import type { ComponentType } from "react";
import { ScrollPad } from "@/components/ScrollPad";
import { Card, T } from "@/components/ui";
import { callsAvailable } from "@/lib/calls/globals";

/**
 * Calls P0 test screen. LiveKit is loaded only on app builds that have its native code; older builds (and Expo Go)
 * show a note instead of stopping the app.
 */
export default function CallTest() {
  if (!callsAvailable) {
    return (
      <ScrollPad>
        <Card title="Call test (P0)" icon="call-outline">
          <T style={{ padding: 14 }}>This app build has no call support yet. Install the new development build (mobile\build-dev.bat) to test calls.</T>
        </Card>
      </ScrollPad>
    );
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { CallTestRoom } = require("@/components/calls/CallTestRoom") as { CallTestRoom: ComponentType };
  return <CallTestRoom />;
}
