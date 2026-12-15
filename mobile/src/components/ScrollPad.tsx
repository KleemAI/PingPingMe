import { useState } from "react";
import { RefreshControl, ScrollView } from "react-native";
import { useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";

/** Scrollable screen body with pull-to-refresh. */
export function ScrollPad({ children, keyboardShouldPersistTaps }: { children: React.ReactNode; keyboardShouldPersistTaps?: "handled" }) {
  const { refresh } = useStore();
  const { c } = useTheme();
  const [busy, setBusy] = useState(false);
  return (
    <ScrollView keyboardShouldPersistTaps={keyboardShouldPersistTaps} style={{ backgroundColor: c.screen }} contentContainerStyle={{ width: "100%", maxWidth: 860, alignSelf: "center", padding: 16, gap: 16, paddingBottom: 40 }}
      refreshControl={<RefreshControl refreshing={busy} onRefresh={async () => { setBusy(true); await refresh(); setBusy(false); }} tintColor={c.accent} />}>
      {children}
    </ScrollView>
  );
}
