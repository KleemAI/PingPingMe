import { useEffect, useRef, useState } from "react";
import { Animated, Easing, StyleSheet, View, useWindowDimensions } from "react-native";
import { Text } from "@/components/Typography";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { isBusy, subscribeBusy } from "@/lib/busy";
import { useTheme } from "@/lib/theme";

const BAR_AFTER_MS = 250; // quick answers show nothing (no flicker)
const PILL_AFTER_MS = 1500; // a longer wait also gets the friendly pill
const MIN_SHOWN_MS = 350; // once shown, stay long enough to be seen
const VIOLET = "#8b5cf6";

/** What the pill says, by how long the wait has lasted so far. */
const WORDS: [number, string][] = [
  [0, "Just a moment…"],
  [4000, "Almost there…"],
  [9000, "Taking a little longer than usual…"],
];
const wordsFor = (ms: number) => WORDS.reduce((w, [at, text]) => (ms >= at ? text : w), WORDS[0][1]);

/** One of the three bouncing dots. */
function Dot({ color, delay }: { color: string; delay: number }) {
  const [v] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([
      Animated.delay(delay),
      Animated.timing(v, { toValue: 1, duration: 300, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      Animated.timing(v, { toValue: 0, duration: 300, easing: Easing.in(Easing.quad), useNativeDriver: true }),
      Animated.delay(400 - delay),
    ]));
    loop.start();
    return () => loop.stop();
  }, [v, delay]);
  return (
    <Animated.View
      style={{
        width: 6, height: 6, borderRadius: 3, backgroundColor: color,
        opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.45, 1] }),
        transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [0, -4] }) }],
      }}
    />
  );
}

/**
 * The loader for slow answers from the server: a thin glowing bar sliding along the top of the screen, plus a small
 * pill with bouncing dots when the wait goes past 1.5 s ("Just a moment…" → "Almost there…" → "Taking a little
 * longer…"). Follows lib/busy (every request the user waits for). Rendered once, in the root layout, over every screen.
 */
export function BusyBar() {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [stage, setStage] = useState<0 | 1 | 2>(0); // 0 hidden · 1 bar · 2 bar + pill
  const [words, setWords] = useState(WORDS[0][1]);
  const started = useRef(0);
  const [slide] = useState(() => new Animated.Value(0));
  const [drop] = useState(() => new Animated.Value(0));

  useEffect(() => {
    let barTimer: ReturnType<typeof setTimeout> | undefined;
    let pillTimer: ReturnType<typeof setTimeout> | undefined;
    let hideTimer: ReturnType<typeof setTimeout> | undefined;
    let shownAt = 0; // when the bar appeared (0: not on screen)
    const clear = () => { clearTimeout(barTimer); clearTimeout(pillTimer); clearTimeout(hideTimer); };
    const onChange = (busy: boolean) => {
      clear();
      if (busy) {
        // a new request while the bar is still fading out continues the same wait
        if (!shownAt) {
          started.current = Date.now();
          barTimer = setTimeout(() => { shownAt = Date.now(); setStage(1); }, BAR_AFTER_MS);
        }
        pillTimer = setTimeout(() => setStage(2), Math.max(0, PILL_AFTER_MS - (Date.now() - started.current)));
      } else if (shownAt) {
        hideTimer = setTimeout(() => { shownAt = 0; setStage(0); }, Math.max(0, MIN_SHOWN_MS - (Date.now() - shownAt)));
      } else setStage(0);
    };
    const off = subscribeBusy(onChange);
    if (isBusy()) onChange(true);
    return () => { off(); clear(); };
  }, []);

  const shown = stage > 0;
  useEffect(() => {
    if (!shown) return;
    slide.setValue(0);
    const loop = Animated.loop(Animated.timing(slide, { toValue: 1, duration: 1250, easing: Easing.bezier(0.45, 0, 0.25, 1), useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [shown, slide]);

  // the pill drops in softly, and its words follow the length of the wait
  useEffect(() => {
    if (stage !== 2) return;
    drop.setValue(0);
    Animated.spring(drop, { toValue: 1, friction: 7, tension: 80, useNativeDriver: true }).start();
    const tick = () => setWords(wordsFor(Date.now() - started.current));
    tick();
    const id = setInterval(tick, 500);
    return () => clearInterval(id);
  }, [stage, drop]);

  if (!shown) return null;
  const barW = width * 0.3;
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { zIndex: 1000, elevation: 1000 }]}>
      <View style={{ position: "absolute", top: insets.top, left: 0, right: 0, height: 3, overflow: "hidden", backgroundColor: c.accentSoft }} accessibilityRole="progressbar" accessibilityLabel="Loading">
        <Animated.View
          style={{
            width: barW, height: 3, flexDirection: "row", borderRadius: 2, overflow: "hidden",
            transform: [{ translateX: slide.interpolate({ inputRange: [0, 1], outputRange: [-barW * 1.1, width + barW * 0.1] }) }],
          }}>
          <View style={{ flex: 1, backgroundColor: c.accent, opacity: 0.55 }} />
          <View style={{ flex: 2, backgroundColor: c.accent }} />
          <View style={{ flex: 2, backgroundColor: VIOLET }} />
          <View style={{ flex: 1, backgroundColor: VIOLET, opacity: 0.55 }} />
        </Animated.View>
      </View>
      {stage === 2 && (
        <Animated.View
          style={{
            position: "absolute", top: insets.top + 12, alignSelf: "center", maxWidth: width - 32,
            flexDirection: "row", alignItems: "center", gap: 10, paddingLeft: 14, paddingRight: 16, paddingVertical: 9,
            borderRadius: 999, backgroundColor: c.card, borderWidth: 1, borderColor: c.borderStrong,
            shadowColor: "#000", shadowOpacity: 0.14, shadowRadius: 14, shadowOffset: { width: 0, height: 6 }, elevation: 8,
            opacity: drop,
            transform: [
              { translateY: drop.interpolate({ inputRange: [0, 1], outputRange: [-12, 0] }) },
              { scale: drop.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) },
            ],
          }}
          accessibilityLiveRegion="polite">
          <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 3, height: 10 }}>
            <Dot color={c.accent} delay={0} />
            <Dot color={c.accent} delay={150} />
            <Dot color={VIOLET} delay={300} />
          </View>
          <Text style={{ color: c.text, fontSize: 13.5, fontWeight: "500", flexShrink: 1 }} numberOfLines={1}>{words}</Text>
        </Animated.View>
      )}
    </View>
  );
}
