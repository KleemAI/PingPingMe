import { ScrollPad } from "@/components/ScrollPad";
import { Card, T } from "@/components/ui";

/** Web: the call test runs only in the phone app (call-test.native.tsx). */
export default function CallTest() {
  return (
    <ScrollPad>
      <Card title="Call test (P0)" icon="call-outline">
        <T muted style={{ padding: 14 }}>The call test runs in the phone app.</T>
      </Card>
    </ScrollPad>
  );
}
