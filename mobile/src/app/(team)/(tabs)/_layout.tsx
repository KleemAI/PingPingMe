import { usePersonalChats } from "@/lib/people";
import { useChatPrefs } from "@/components/ChatFolders";
import { countInboxes } from "@/shared/chatList";
import { useMemo } from "react";
import { router, Tabs } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useTeam } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { overview } from "@/lib/format";
import { HeaderActions } from "@/components/ui";
import { useGlassTabs } from "@/components/p2p/glass";

export default function TeamTabs() {
  const { c } = useTheme();
  const tabs = useGlassTabs(c.accent);
  const { db, me, now } = useTeam();
  const o = useMemo(() => overview(db, now, me.id), [db, now, me.id]);
  const { chats, groups } = usePersonalChats();
  const counts = countInboxes(useChatPrefs(), db, chats, groups);
  const unread = counts.customer + counts.business;
  const alerts = o.unanswered.length + o.resellerOverdue.length + o.overdueCases.length + o.failedSends.length + o.dueReminders.length;

  const icon = (name: keyof typeof Ionicons.glyphMap) => function TabIcon({ color, focused }: { color: import("react-native").ColorValue; focused: boolean }) {
    return <Ionicons name={(focused ? name : `${name}-outline`) as keyof typeof Ionicons.glyphMap} size={24} color={color as string} />;
  };

  return (
    <Tabs screenOptions={{
      headerRight: () => <HeaderActions />,
      ...tabs,
    }}>
      <Tabs.Screen name="inbox" options={{ title: "Chats", tabBarIcon: icon("chatbubbles"), tabBarBadge: unread || undefined }} />
      <Tabs.Screen name="calls" options={{ title: "Calls", tabBarIcon: icon("call") }} />
      <Tabs.Screen name="index" options={{ title: "Work", tabBarIcon: icon("briefcase"), tabBarBadge: alerts || undefined }} />
      <Tabs.Screen name="market" options={{ title: "Market", tabBarIcon: icon("storefront") }}
        listeners={{ tabPress: (e) => { e.preventDefault(); router.push("/p2p"); } }} />
      <Tabs.Screen name="more" options={{ title: "More", tabBarIcon: icon("menu"), tabBarBadge: o.openCases.length || undefined }} />
      {/* href=null redirects away from these screens in SDK 58. Keep their routes reachable from Work. */}
      <Tabs.Screen name="requests" options={{ title: "Requests", tabBarButton: () => null, tabBarItemStyle: { display: "none" } }} />
      <Tabs.Screen name="orders" options={{ title: "Orders", tabBarButton: () => null, tabBarItemStyle: { display: "none" } }} />
    </Tabs>
  );
}
