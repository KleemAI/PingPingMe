import { createContext, useContext, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Animated, Platform, StyleSheet, View, type DimensionValue, type StyleProp, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "@/lib/theme";

// Grey shapes in the layout of the real screen while the first data loads, so the app feels fast
// and nothing jumps much when the data arrives. Bones take their colour from the theme (light + dark).

export function useReduceMotion() {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    let alive = true;
    AccessibilityInfo.isReduceMotionEnabled().then((v) => { if (alive) setReduce(v); }).catch(() => {});
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduce);
    return () => { alive = false; sub.remove(); };
  }, []);
  return reduce;
}

// true inside a Skeleton root: nested skeletons don't pulse twice or repeat the "Loading" label
const InSkeleton = createContext(false);

/** Root of a skeleton: one gentle pulse for all bones inside (none if the user prefers reduced motion). */
export function Skeleton({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const nested = useContext(InSkeleton);
  const reduce = useReduceMotion();
  const opacity = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (nested || reduce) { opacity.setValue(1); return; }
    const native = Platform.OS !== "web"; // the native driver doesn't exist on web
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(opacity, { toValue: 0.45, duration: 800, useNativeDriver: native }),
      Animated.timing(opacity, { toValue: 1, duration: 800, useNativeDriver: native }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [nested, reduce, opacity]);
  if (nested) return <View style={style}>{children}</View>;
  return (
    <InSkeleton.Provider value>
      <Animated.View style={[style, { opacity }]} accessible accessibilityRole="progressbar" accessibilityLabel="Loading" accessibilityState={{ busy: true }}>
        {children}
      </Animated.View>
    </InSkeleton.Provider>
  );
}

/** One grey block. Put it inside a Skeleton so it pulses. */
export function Bone({ w = "100%", h = 12, r = 6, style }: { w?: DimensionValue; h?: number; r?: number; style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme();
  return <View style={[{ width: w, height: h, borderRadius: r, backgroundColor: c.borderStrong }, style]} />;
}

// fixed widths (not random) so the skeleton doesn't change shape on every render
const NAME_W: DimensionValue[] = ["55%", "40%", "65%", "48%", "35%", "58%", "44%", "62%"];
const SUB_W: DimensionValue[] = ["80%", "70%", "60%", "85%", "75%", "65%", "78%", "55%"];

/** A chat-list row: avatar circle + name and last-message lines (same sizes as the real rows). */
export function RowSkeleton({ i = 0, avatar = 50, divider = true }: { i?: number; avatar?: number; divider?: boolean }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingLeft: 14 }}>
      <View style={{ paddingVertical: 10 }}><Bone w={avatar} h={avatar} r={avatar / 2} /></View>
      <View style={{ flex: 1, paddingVertical: 12, paddingRight: 14, gap: 9, borderBottomWidth: divider ? StyleSheet.hairlineWidth : 0, borderColor: c.border }}>
        <Bone w={NAME_W[i % NAME_W.length]} h={13} />
        <Bone w={SUB_W[i % SUB_W.length]} h={11} />
      </View>
    </View>
  );
}

/** A column of row skeletons. */
export function ListSkeleton({ rows = 8, avatar, divider, style }: { rows?: number; avatar?: number; divider?: boolean; style?: StyleProp<ViewStyle> }) {
  return (
    <Skeleton style={style}>
      {Array.from({ length: rows }, (_, i) => <RowSkeleton key={i} i={i} avatar={avatar} divider={divider} />)}
    </Skeleton>
  );
}

// [side, width, height]: a believable back-and-forth
const BUBBLES: ["l" | "r", DimensionValue, number][] = [
  ["l", "58%", 38], ["l", "42%", 38], ["r", "64%", 56], ["l", "50%", 38], ["r", "38%", 38], ["r", "56%", 38], ["l", "70%", 56], ["r", "46%", 38],
];

/** A chat thread: message bubbles left and right, newest at the bottom. */
export function ThreadSkeleton({ style }: { style?: StyleProp<ViewStyle> }) {
  const { c } = useTheme();
  return (
    <Skeleton style={[{ flex: 1, justifyContent: "flex-end", paddingHorizontal: 10, paddingVertical: 12, gap: 8 }, style]}>
      {BUBBLES.map(([side, w, h], i) => (
        <View key={i} style={{ width: w, height: h, borderRadius: 14, alignSelf: side === "r" ? "flex-end" : "flex-start", backgroundColor: side === "r" ? c.bubbleOut : c.borderStrong }} />
      ))}
    </Skeleton>
  );
}

/** A header title placeholder (avatar + name + subtitle) for Stack.Screen headerTitle. */
export function HeaderSkeleton() {
  return (
    <Skeleton style={{ flexDirection: "row", alignItems: "center", gap: 10, width: 200 }}>
      <Bone w={36} h={36} r={18} />
      <View style={{ flex: 1, gap: 7 }}><Bone w="75%" h={12} /><Bone w="50%" h={9} /></View>
    </Skeleton>
  );
}

/** A whole first-load screen: header bar with a title, then list rows. Used before the app's navigator exists. */
export function ScreenSkeleton() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Skeleton style={{ flex: 1, backgroundColor: c.screen }}>
      <View style={{ paddingTop: insets.top, backgroundColor: c.header }}>
        <View style={{ height: 56, flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 16 }}>
          <Bone w={120} h={18} r={8} />
          <Bone w={26} h={26} r={13} />
        </View>
      </View>
      <View style={{ flex: 1, backgroundColor: c.card }}>
        {Array.from({ length: 9 }, (_, i) => <RowSkeleton key={i} i={i} />)}
      </View>
    </Skeleton>
  );
}
