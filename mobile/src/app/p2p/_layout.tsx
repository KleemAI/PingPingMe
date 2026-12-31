import { useAppFont } from "@/components/Typography";
import { Redirect, Stack } from "expo-router";
import { ScreenSkeleton } from "@/components/Skeleton";
import { useStore } from "@/lib/store";
import { P2PProvider } from "@/lib/p2p";
import { useGlass } from "@/components/p2p/glass";

/** P2P market — for every signed-in user (customers start here; team and resellers open it from More / Account). */
export default function P2PLayout() {
  const fontFamily = useAppFont();
  const { ready, token, state } = useStore();
  const g = useGlass();
  if (!ready || (token && !state)) return <ScreenSkeleton />;
  if (!token || !state) return <Redirect href="/login" />;
  return (
    <P2PProvider>
      <Stack screenOptions={{ headerStyle: { backgroundColor: g.bar }, headerTitleStyle: { fontFamily, fontSize: 19, fontWeight: "600" }, headerShadowVisible: false, headerTintColor: g.text, contentStyle: { backgroundColor: g.screen }, headerBackButtonDisplayMode: "minimal" }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="trade/[id]" options={{ title: "Checkout" }} />
        <Stack.Screen name="order/[id]" options={{ title: "Order" }} />
        <Stack.Screen name="shop-chat/[id]" options={{ title: "Shop menu" }} />
        <Stack.Screen name="merchant/[id]" options={{ title: "Seller shop" }} />
        <Stack.Screen name="new-ad" options={{ title: "Sell a product", presentation: "modal" }} />
        <Stack.Screen name="ad-privacy" options={{ title: "Ad privacy & interests" }} />
        <Stack.Screen name="appeals" options={{ title: "P2P appeals" }} />
      </Stack>
    </P2PProvider>
  );
}
