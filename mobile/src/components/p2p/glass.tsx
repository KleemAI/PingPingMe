import { Platform, Pressable, ScrollView, View, type StyleProp, type ViewStyle } from "react-native";
import { Text, TextInput, useAppFont } from "@/components/Typography";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "@/lib/theme";

/** Compatibility layer for screens that use the original surface names. */
export function useGlass() {
  const { c, dark } = useTheme();
  return {
    dark, text: c.text, muted: c.muted, screen: c.screen, glows: dark ? c.backdrop : undefined,
    card: c.surface, cardPressed: c.accentSoft, sheen: dark ? "linear-gradient(155deg, rgba(255,255,255,0.04), rgba(255,255,255,0) 48%)" : undefined, border: c.border,
    divider: c.border, field: c.card2, fieldBorder: c.borderStrong, tile: undefined,
    accent: c.accentStrong, accentSoft: c.accentSoft, pill: undefined,
    pillBorder: c.border, pillGlow: dark ? "0 0 16px rgba(121,193,255,0.25)" : undefined, cardShadow: dark ? "0 8px 20px rgba(0,0,0,0.18)" : undefined,
    chipOn: c.accentSoft, chipOnText: c.accentStrong, bar: c.card, barActive: c.accentSoft,
  };
}

export type Glass = ReturnType<typeof useGlass>;

/** Themed screen surface. */
export function GlassScreen({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const g = useGlass();
  return (
    <View style={[{ flex: 1, backgroundColor: g.screen, backgroundImage: g.glows }, style]}>
      {children}
    </View>
  );
}

/** Bordered card. */
export function GlassCard({ children, style, onPress, radius = 14 }: { children: React.ReactNode; style?: StyleProp<ViewStyle>; onPress?: () => void; radius?: number }) {
  const g = useGlass();
  const base: ViewStyle = { borderRadius: radius, borderWidth: 1, borderColor: g.border, overflow: "hidden", boxShadow: g.cardShadow };
  if (!onPress) return <View style={[base, { backgroundColor: g.card, backgroundImage: g.sheen }, style]}>{children}</View>;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [base, { backgroundColor: pressed ? g.cardPressed : g.card, backgroundImage: g.sheen }, style]}>
      {children}
    </Pressable>
  );
}

/** Glowing rounded pill ("View"). */
export function GlassPill({ label, onPress, style }: { label: string; onPress?: () => void; style?: StyleProp<ViewStyle> }) {
  const g = useGlass();
  return (
    <Pressable onPress={onPress} accessibilityRole="button"
      style={({ pressed }) => [{ borderRadius: 12, backgroundColor: g.accent, justifyContent: "center", minHeight: 44, paddingHorizontal: 22, paddingVertical: 10, opacity: pressed ? 0.8 : 1 }, style]}>
      <Text style={{ color: g.dark ? g.screen : "#fff", fontWeight: "600", fontSize: 15 }}>{label}</Text>
    </Pressable>
  );
}

/** Search field + filter button, glass style. */
export function GlassSearch({ value, onChange, placeholder, onFilter, filterOn }: { value: string; onChange: (v: string) => void; placeholder: string; onFilter?: () => void; filterOn?: boolean }) {
  const g = useGlass();
  return (
    <View style={{ flexDirection: "row", gap: 10, paddingHorizontal: 16, paddingTop: 6 }}>
      <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 10, height: 46, borderRadius: 14, borderWidth: 1, borderColor: g.fieldBorder, backgroundColor: g.field, paddingHorizontal: 14 }}>
        <Ionicons name="search" size={20} color={g.muted} />
        <TextInput value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor={g.muted} style={{ flex: 1, color: g.text, fontSize: 16 }} />
        {!!value && <Pressable onPress={() => onChange("")} hitSlop={8} accessibilityLabel="Clear search"><Ionicons name="close-circle" size={18} color={g.muted} /></Pressable>}
      </View>
      {onFilter && (
        <Pressable onPress={onFilter} accessibilityLabel="Filters"
          style={{ width: 46, height: 46, borderRadius: 14, borderWidth: 1, borderColor: filterOn ? g.accent : g.fieldBorder, backgroundColor: filterOn ? g.accentSoft : g.field, alignItems: "center", justifyContent: "center" }}>
          <Ionicons name="options-outline" size={22} color={filterOn ? g.accent : g.text} />
        </Pressable>
      )}
    </View>
  );
}

/** Category chips: outlined glass, the chosen one solid. */
export function GlassChips({ items, value, onChange }: { items: string[]; value: string; onChange: (v: string) => void }) {
  const g = useGlass();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingVertical: 12 }}>
      {items.map((it) => {
        const on = it === value;
        return (
          <Pressable key={it} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => onChange(it)}
            style={{ borderRadius: 12, minHeight: 40, justifyContent: "center", paddingHorizontal: 14, paddingVertical: 8, borderWidth: 1, borderColor: on ? g.chipOn : g.fieldBorder, backgroundColor: on ? g.chipOn : g.field, boxShadow: on ? g.pillGlow : undefined }}>
            <Text style={{ color: on ? g.chipOnText : g.text, fontSize: 15, fontWeight: on ? "700" : "500" }}>{it}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** Floating glass tab bar + dark header, shared by every tab navigator in the app. */
export function useGlassTabs(badge?: string) {
  const fontFamily = useAppFont();
  const { c } = useTheme();
  const g = useGlass();
  const insets = useSafeAreaInsets();
  return {
    tabBarActiveTintColor: c.accentStrong, tabBarInactiveTintColor: g.muted,
    tabBarHideOnKeyboard: Platform.OS === "android",
    tabBarActiveBackgroundColor: g.barActive,
    tabBarStyle: {
      backgroundColor: g.bar, borderTopWidth: 1, borderTopColor: g.border,
      height: 64 + insets.bottom, paddingBottom: insets.bottom, paddingTop: 0,
      boxShadow: g.cardShadow, elevation: 0,
    },
    tabBarItemStyle: { borderRadius: 14, marginVertical: Platform.OS === "web" ? 0 : 6, marginHorizontal: 4, paddingTop: 2, paddingBottom: 2, overflow: "hidden" },
    tabBarLabelStyle: { fontFamily, fontSize: 12, fontWeight: "600", marginTop: 1 },
    headerStyle: { backgroundColor: c.header }, headerShadowVisible: false, headerTintColor: g.text,
    headerTitleStyle: { fontFamily, fontWeight: "600", fontSize: 24 },
    sceneStyle: { backgroundColor: g.screen },
    tabBarBadgeStyle: { fontFamily, backgroundColor: badge ?? c.danger, color: "#fff", fontSize: 11 },
  } as const;
}

/** Fixed backdrop beneath scrolling content. */
export function Glows() {
  const { glows } = useGlass();
  return glows ? <View pointerEvents="none" style={{ position: "absolute", inset: 0, backgroundImage: glows }} /> : null;
}
