import { View } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "@/lib/theme";
import { Button, T } from "@/components/ui";

/** Web: calls run in the phone app (call/[id].native.tsx). */
export default function CallScreen() {
  const { c } = useTheme();
  return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 14, padding: 24, backgroundColor: c.screen }}>
      <Ionicons name="call-outline" size={44} color={c.muted} />
      <T weight="600" size={17}>Calls work in the phone app</T>
      <Button variant="outline" title="Back" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />
    </View>
  );
}
