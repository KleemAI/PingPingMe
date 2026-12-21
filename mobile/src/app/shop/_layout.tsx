import { useAppFont } from "@/components/Typography";
import { Redirect, Stack } from "expo-router";
import { ScreenSkeleton } from "@/components/Skeleton";
import { HOME, useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";

/** Customer area: catalogue, chat with us, my requests, account (the P2P market is its own stack). */
export default function ShopLayout() {
  const fontFamily = useAppFont();
  const { ready, token, state } = useStore();
  const { c } = useTheme();
  if (!ready || (token && !state)) return <ScreenSkeleton />;
  if (!token || !state) return <Redirect href="/login" />;
  if (state.scope !== "customer") return <Redirect href={HOME[state.scope]} />;
  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: c.header }, headerShadowVisible: false, headerTitleStyle: { fontFamily, fontSize: 19, fontWeight: "600" }, headerTintColor: c.text, contentStyle: { backgroundColor: c.screen }, headerBackButtonDisplayMode: "minimal" }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="support" options={{ title: "Chat" }} />
    </Stack>
  );
}
