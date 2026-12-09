import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ActivityIndicator, AppState, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import Constants, { ExecutionEnvironment } from "expo-constants";
import { isRunningInExpoGo } from "expo";
import { CallNotify } from "../../../modules/call-notify";
import { useTheme } from "@/lib/theme";
import { Button, T } from "@/components/ui";

type Permission = "checking" | "ready" | "required" | "unavailable";

function needsFullScreenAccess() {
  return Platform.OS === "android" && Number(Platform.Version) >= 34
    && !isRunningInExpoGo() && Constants.executionEnvironment !== ExecutionEnvironment.StoreClient;
}

export function FullScreenCallGate({ children }: { children: ReactNode }) {
  const { c } = useTheme();
  const [permission, setPermission] = useState<Permission>(() => needsFullScreenAccess() ? "checking" : "ready");
  const [settingsError, setSettingsError] = useState(false);
  const recheck = useCallback(() => {
    let current: Permission;
    try {
      current = CallNotify?.checkFullScreenSetup?.() ?? "unavailable";
    } catch {
      current = "unavailable";
    }
    setPermission(current);
    return current;
  }, []);

  useEffect(() => {
    if (permission === "ready") return;
    const initialCheck = permission === "checking" ? setTimeout(recheck, 0) : undefined;
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") recheck();
    });
    return () => {
      if (initialCheck !== undefined) clearTimeout(initialCheck);
      subscription.remove();
    };
  }, [permission, recheck]);

  if (permission === "ready") return <>{children}</>;
  if (permission === "checking") return (
    <View style={[styles.loading, { backgroundColor: c.screen }]}>
      <ActivityIndicator accessibilityLabel="Checking call permission" color={c.accentStrong} />
    </View>
  );

  const openSettings = () => {
    setSettingsError(false);
    if (recheck() !== "required") return;
    try {
      if (CallNotify?.openFullScreenSettings()) return;
    } catch {
      // Some Android builds cannot open the dedicated settings screen.
    }
    setSettingsError(true);
  };

  return (
    <SafeAreaView style={[styles.screen, { backgroundColor: c.screen }]}>
      <ScrollView contentContainerStyle={styles.content} bounces={false}>
        <View style={[styles.card, { borderColor: c.border, backgroundColor: c.card }]}>
          <View style={[styles.icon, { backgroundColor: c.accentSoft }]}>
            <Ionicons name="call-outline" size={30} color={c.accentStrong} />
          </View>
          <View style={styles.heading}>
            <Text accessibilityRole="header" style={[styles.title, { color: c.text }]}>Show incoming calls</Text>
            <T muted style={styles.center}>Allow full-screen calls so you can answer even when your phone is locked.</T>
          </View>
          {permission === "required" ? (
            <>
              <View style={[styles.instructions, { backgroundColor: c.card2 }]}>
                <Ionicons name="settings-outline" size={20} color={c.accentStrong} />
                <View style={styles.instructionText}>
                  <T weight="600">One-time Android setup</T>
                  <T size={13} muted>Turn on full-screen notifications for this app, then return to continue.</T>
                </View>
              </View>
              {settingsError && <T color={c.danger} size={13}>Open Special app access in Android Settings and select Full-screen notifications.</T>}
              <Button title="Open Android Settings" icon="arrow-forward" onPress={openSettings} />
              {settingsError && <Button title="Check permission" variant="ghost" onPress={recheck} />}
            </>
          ) : (
            <>
              <T muted style={styles.center}>The app couldn’t check call access. Update to the latest app build, then try again.</T>
              <Button title="Check permission" icon="refresh" onPress={recheck} />
            </>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  loading: { flex: 1, alignItems: "center", justifyContent: "center" },
  content: { flexGrow: 1, justifyContent: "center", padding: 20 },
  card: { width: "100%", maxWidth: 420, alignSelf: "center", gap: 20, padding: 22, borderRadius: 28, borderWidth: 1 },
  icon: { width: 64, height: 64, alignSelf: "center", alignItems: "center", justifyContent: "center", borderRadius: 22 },
  heading: { gap: 8 },
  title: { textAlign: "center", fontSize: 25, fontWeight: "700" },
  center: { textAlign: "center" },
  instructions: { flexDirection: "row", alignItems: "flex-start", gap: 12, padding: 14, borderRadius: 16 },
  instructionText: { flex: 1, gap: 3 },
});
