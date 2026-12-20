import { useState } from "react";
import { View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Button, Card, T } from "@/components/ui";
import { useP2P } from "@/lib/p2p";
import { isolatedMarketTest } from "@/lib/storage";
import { useTheme } from "@/lib/theme";
import { CameraCheck } from "./CameraCheck";

export function FaceCheck() {
  const { s, run, reload } = useP2P();
  const { c, tone } = useTheme();
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const status = s.faceSimulation;
  if (isolatedMarketTest && s.faceCamera) return <CameraCheck key={s.faceCamera} status={s.faceCamera} />;
  if (!isolatedMarketTest || !status) return null;

  const passed = status === "passed";
  const failed = status === "failed" && !choosing;
  const color = passed ? tone("green") : failed ? tone("amber") : { bg: c.accentSoft, fg: c.accentStrong };
  const submit = async (scenario: "live" | "photo" | "reset") => {
    setBusy(true);
    try {
      await run("p2p.face.simulate", { scenario });
      setChoosing(false);
    } catch {
      // The store reports the error. Another device may already have passed.
      await reload();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <View style={{ padding: 16, gap: 12 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          <View style={{ width: 48, height: 48, borderRadius: 16, backgroundColor: color.bg, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name={passed ? "checkmark-circle-outline" : failed ? "alert-circle-outline" : "scan-outline"} color={color.fg} size={26} />
          </View>
          <View accessibilityLiveRegion="polite" style={{ flex: 1, gap: 2 }}>
            <T muted size={12}>Seller verification · Simulation</T>
            <T size={18} weight="600">{passed ? "Face check passed" : failed ? "Face check failed" : "Live face check"}</T>
          </View>
        </View>
        <T muted size={14}>
          {passed ? "Your ads stay private until seller approval."
            : failed ? "The simulated still photo failed. Try again and choose Simulate pass."
            : choosing ? "Choose a test result. No camera or photo is used."
            : "Try a simulated liveness check for all your pending ads. Your camera stays off."}
        </T>
        {passed ? (
          <Button variant="outline" icon="refresh-outline" title="Reset simulation" disabled={busy} onPress={() => submit("reset")} />
        ) : choosing ? (
          <View style={{ gap: 8 }}>
            <Button title="Simulate pass" disabled={busy} onPress={() => submit("live")} />
            <Button variant="outline" title="Simulate failure" disabled={busy} onPress={() => submit("photo")} />
            <Button variant="ghost" title="Cancel" disabled={busy} onPress={() => setChoosing(false)} />
          </View>
        ) : (
          <Button title={failed ? "Try again" : "Start face check"} disabled={busy} onPress={() => setChoosing(true)} />
        )}
      </View>
    </Card>
  );
}
