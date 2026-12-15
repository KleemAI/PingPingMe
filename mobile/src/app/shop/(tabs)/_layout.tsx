import { useTeamChatSeen } from "@/lib/seen";
import { router, Tabs } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import type { ColorValue } from "react-native";
import { useCustomer } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { HeaderActions } from "@/components/ui";
import { useGlassTabs } from "@/components/p2p/glass";
import { usePersonalChats } from "@/lib/people";

/** Customer tabs (the phone version of the website's side menu). */
export default function ShopTabs() {
  const { c } = useTheme();
  const tabs = useGlassTabs(c.accent);
  const { cs, now } = useCustomer();
  const { seen } = useTeamChatSeen();
  const supportUnread = seen ? cs.messages.filter(m=>m.direction==="out" && m.createdAt>seen && !m.disappeared && (!m.expiresAt || m.expiresAt>now)).length : 0;
  const open = cs.requests.filter((r) => !["completed", "cancelled"].includes(r.status)).length;
  const { unread: pmUnread } = usePersonalChats();
  const icon = (name: keyof typeof Ionicons.glyphMap) => function TabIcon({ color, focused }: { color: ColorValue; focused: boolean }) {
    return <Ionicons name={(focused ? name : `${name}-outline`) as keyof typeof Ionicons.glyphMap} size={24} color={color as string} />;
  };
  return (
    <Tabs screenOptions={{
      headerRight: () => <HeaderActions />,
      ...tabs,
    }}>
      <Tabs.Screen name="chat" options={{ title: "Chats", tabBarLabel: "Chats", tabBarIcon: icon("chatbubbles"), tabBarBadge: (pmUnread + supportUnread) || undefined }} />
      <Tabs.Screen name="calls" options={{ title: "Calls", tabBarIcon: icon("call") }} />
      <Tabs.Screen name="index" options={{ title: "Products & services", tabBarLabel: "Products", tabBarIcon: icon("bag-handle"), tabBarBadge: open || undefined }} />
      <Tabs.Screen name="requests" options={{ title: "My requests", tabBarButton: () => null, tabBarItemStyle: { display:"none" } }} />
      <Tabs.Screen name="p2p" options={{ title: "Market", tabBarLabel: "Market", tabBarIcon: icon("storefront") }}
        listeners={{ tabPress: (e) => { e.preventDefault(); router.push("/p2p"); } }} />
      <Tabs.Screen name="account" options={{ title: "More", tabBarIcon: icon("menu") }} />
    </Tabs>
  );
}
