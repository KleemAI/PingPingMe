import { router, Tabs } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useWindowDimensions, View, type ColorValue } from "react-native";
import { Text } from "@/components/Typography";
import { useP2P } from "@/lib/p2p";
import { HeaderActions } from "@/components/ui";
import { useGlass, useGlassTabs } from "@/components/p2p/glass";

/** P2P tabs with a floating glass tab bar; the chosen tab sits in a soft pill. */
export default function P2PTabs() {
  const g = useGlass();
  const tabs = useGlassTabs();
  const { s, isAdmin, isTeam } = useP2P();
  const { width } = useWindowDimensions();
  const compact = width < 440 && (!isTeam || isAdmin);
  const itemStyle = { ...tabs.tabBarItemStyle, marginHorizontal: compact ? 1 : 2 };
  const labelStyle = { ...tabs.tabBarLabelStyle, fontSize: compact ? 11 : 12 };
  const wideTab = {
    tabBarItemStyle: { ...itemStyle, flex: 1.5 },
    tabBarLabel: ({ color, children }: { color: ColorValue; children: string }) => (
      <Text numberOfLines={1} adjustsFontSizeToFit style={{ ...labelStyle, color }}>{children}</Text>
    ),
  };
  const todo = s.orders.filter((o) => (o.sellerId === s.meId && o.status === "paid") || (o.buyerId === s.meId && o.status === "pending_payment")).length;
  const icon = (name: keyof typeof Ionicons.glyphMap) => function TabIcon({ color, focused }: { color: ColorValue; focused: boolean }) {
    return <Ionicons name={(focused ? name : `${name}-outline`) as keyof typeof Ionicons.glyphMap} size={23} color={color as string} />;
  };
  return (
    <View style={{ flex: 1, backgroundColor: g.screen }}>
      <Tabs backBehavior="history" safeAreaInsets={{ bottom: 0 }} screenOptions={{
        headerRight: () => <HeaderActions />,
        ...tabs,
        tabBarLabelPosition: "below-icon",
        tabBarItemStyle: itemStyle,
        tabBarLabelStyle: labelStyle,
      }}>
        <Tabs.Screen name="index" options={{ title: "P2P", tabBarLabel: "P2P", tabBarIcon: icon("storefront"), headerShown: false }} />
        <Tabs.Screen name="orders" options={{ title: "My orders", tabBarLabel: "Orders", tabBarIcon: icon("cube"), tabBarBadge: todo || undefined }} />
        <Tabs.Screen name="ads" options={{ ...wideTab, title: "My Products", tabBarIcon: icon("bag-handle") }} />
        <Tabs.Screen name="advertising"
          options={{ ...wideTab, title: "Ads Manager", tabBarIcon: icon("megaphone") }}
          listeners={({ route }) => ({
            tabPress: (event) => {
              // The tab opens campaigns even if Promote previously selected a product.
              if (route.params && "product" in route.params) {
                event.preventDefault();
                router.navigate("/p2p/advertising");
              }
            },
          })}
        />
        <Tabs.Screen name="verification" options={{
          href: isTeam && !isAdmin ? null : undefined,
          title: "Verification",
          tabBarIcon: icon("shield-checkmark"),
          tabBarBadge: s.sellerApplications?.length || undefined,
          tabBarAccessibilityLabel: "Verification",
          ...(compact ? { tabBarLabel: "Verify" } : wideTab),
        }} />
        <Tabs.Screen name="profile" options={{ title: "Profile", tabBarIcon: icon("person-circle") }} />
      </Tabs>
    </View>
  );
}
