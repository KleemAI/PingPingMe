import { Pressable, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { T } from "@/components/ui";
import { useTheme } from "@/lib/theme";
import type { ShopThread } from "@/shared/chatShop";

export function ShopThreads({ threads }: { threads: ShopThread[] }) {
  const { c } = useTheme();
  return <>{threads.map(thread => (
    <Pressable key={thread.sellerId + "/" + thread.buyerId} accessibilityRole="button"
      onPress={() => router.push({ pathname: "/p2p/shop-chat/[id]",
        params: { id: thread.sellerId, ...(thread.asSeller && { buyer: thread.buyerId }) } })}
      style={({ pressed }) => ({ flexDirection: "row", gap: 12, alignItems: "center", paddingHorizontal: 16,
        paddingVertical: 12, backgroundColor: pressed ? c.card2 : c.card, borderBottomWidth: 1, borderColor: c.border })}>
      <View style={{ borderRadius: 24, padding: 12, backgroundColor: c.accentSoft }}>
        <Ionicons name="storefront-outline" size={21} color={c.accentStrong} />
      </View>
      <View style={{ flex: 1, gap: 4 }}>
        <T numberOfLines={1} weight="600" size={16}>{thread.name}</T>
        <T numberOfLines={1} muted size={14}>{thread.asSeller ? "Shop enquiry" : "Shop"} · {thread.messages.at(-1)?.text || "Attachment"}</T>
      </View>
    </Pressable>
  ))}</>;
}
