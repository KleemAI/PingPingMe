import { useMemo, useState } from "react";
import { meetingParts, meetingCode } from "@/shared/meetings";
import { router } from "expo-router";
import { Platform, Pressable, ScrollView, View } from "react-native";
import { Text } from "@/components/Typography";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useTheme } from "@/lib/theme";
import { EMOJI, FOLD_FIRST, FOLD_STEP, STICKERS, fold, parse, stickerText, type Line, type Span, type Sticker } from "@/lib/chatFormat";
import { T } from "./ui";

const MONO = Platform.select({ ios: "Menlo", android: "monospace", default: "monospace" });

/** Message text with WhatsApp-style formatting, big emoji and stickers. */
export function RichText({ text, size = 15 }: { text: string; size?: number }) {
  const { c } = useTheme();
  // long messages (up to 68,000 characters) are folded: "Read more" shows the next part
  const [limit, setLimit] = useState(FOLD_FIRST);
  const shown = useMemo(() => fold(text, limit), [text, limit]);
  const p = useMemo(() => parse(shown.text), [shown.text]);
  if (p.sticker) return <StickerView s={p.sticker} />;
  if (p.jumbo) return <Text style={{ fontSize: 46, lineHeight: 56 }}>{text.trim()}</Text>;
  const spans = (l: Line) => l.spans.map((s: Span, i: number) => (
    <Text key={i} style={{
      fontWeight: s.b ? "700" : undefined, fontStyle: s.i ? "italic" : undefined, textDecorationLine: s.s ? "line-through" : undefined,
      ...(s.code ? { fontFamily: MONO, fontSize: size - 1.5, backgroundColor: "rgba(127,127,127,0.18)" } : {}),
    }}>{s.code ? s.text : meetingParts(s.text).map((part,k)=>k%2
      ? <Text key={k} accessibilityRole="link" style={{textDecorationLine:"underline",fontWeight:"600"}} onPress={e=>{
          e.stopPropagation();
          router.push({pathname:"/meeting",params:{code:meetingCode(part)}});
        }}>Preview call</Text>
      : part)}</Text>
  ));
  return (
    <View style={{ gap: 1 }}>
      {p.lines.map((l, i) => {
        const base = { color: c.text, fontSize: size, lineHeight: size * 1.35 };
        if (l.kind === "quote") return <View key={i} style={{ borderLeftWidth: 3, borderColor: c.accent, paddingLeft: 8, marginVertical: 1 }}><Text style={{ ...base, color: c.muted }}>{spans(l)}</Text></View>;
        if (l.kind === "bullet" || l.kind === "number") {
          return (
            <View key={i} style={{ flexDirection: "row", gap: 6, paddingLeft: 2 }}>
              <Text style={{ ...base, minWidth: 14 }}>{l.kind === "bullet" ? "•" : `${l.n}.`}</Text>
              <Text style={{ ...base, flexShrink: 1 }}>{spans(l)}</Text>
            </View>
          );
        }
        if (l.kind === "code") return <Text key={i} style={{ ...base, fontFamily: MONO, fontSize: size - 1.5, backgroundColor: "rgba(127,127,127,0.14)", paddingHorizontal: 6 }}>{l.spans[0]?.text || " "}</Text>;
        return <Text key={i} style={base}>{l.spans.length ? spans(l) : " "}</Text>;
      })}
      {shown.more && (
        <Pressable onPress={() => setLimit((l) => (l === FOLD_FIRST ? FOLD_STEP : l + FOLD_STEP))} hitSlop={8} accessibilityRole="button">
          <Text style={{ color: c.accentStrong, fontWeight: "700", fontSize: size, marginTop: 2 }}>Read more</Text>
        </Pressable>
      )}
    </View>
  );
}

export function StickerView({ s, small }: { s: Sticker; small?: boolean }) {
  if (!s.label) return <Text style={{ fontSize: small ? 34 : 72, lineHeight: small ? 42 : 84 }}>{s.emoji}</Text>;
  return (
    <View style={{ alignItems: "center", gap: small ? 0 : 4, backgroundColor: s.color ?? "#e5e7eb", borderRadius: small ? 12 : 18, paddingHorizontal: small ? 6 : 16, paddingVertical: small ? 6 : 12, minWidth: small ? 0 : 130, transform: [{ rotate: small ? "0deg" : "-2deg" }] }}>
      <Text style={{ fontSize: small ? 22 : 44, lineHeight: small ? 28 : 52 }}>{s.emoji}</Text>
      <Text style={{ fontSize: small ? 10.5 : 16, fontWeight: "800", color: "#1f2937", textAlign: "center" }} numberOfLines={2}>{s.label}</Text>
    </View>
  );
}

/** True when a message is only a sticker or 1–3 emoji — shown without a bubble. */
export const isBare = (text: string) => { const p = parse(text); return !!(p.sticker || p.jumbo); };

let recentEmoji: string[] = [];
function rememberEmoji(e: string) {
  recentEmoji = [e, ...recentEmoji.filter(x => x !== e)].slice(0, 24);
  return recentEmoji;
}

/** Emoji + sticker picker shown above the message box. */
export function EmojiPanel({ onEmoji, onSticker, height = 290 }: { onEmoji: (e: string) => void; onSticker?: (text: string) => void; height?: number }) {
  const { c } = useTheme();
  const [recent, setRecent] = useState(recentEmoji);
  const [tab, setTab] = useState<string>(recent.length ? "recent" : EMOJI[0].id);
  const tabs = [...(recent.length ? [{ id: "recent", icon: "🕘" }] : []), ...EMOJI.map((e) => ({ id: e.id, icon: e.icon })), ...(onSticker ? [{ id: "stickers", icon: "🏷️" }] : [])];
  const list = tab === "recent" ? recent : EMOJI.find((e) => e.id === tab)?.list ?? [];
  const pick = (e: string) => { setRecent(rememberEmoji(e)); onEmoji(e); };
  return (
    <View style={{ height, backgroundColor: c.card, borderRadius: 14, borderWidth: 1, borderColor: c.border, marginTop: 6, overflow: "hidden" }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 4 }} style={{ borderBottomWidth: 1, borderColor: c.border }}>
        {tabs.map((t) => (
          <Pressable key={t.id} onPress={() => setTab(t.id)} accessibilityLabel={t.id} style={{ paddingHorizontal: 10, paddingVertical: 7, borderBottomWidth: 2, borderColor: tab === t.id ? c.accent : "transparent" }}>
            <Text style={{ fontSize: 20 }}>{t.icon}</Text>
          </Pressable>
        ))}
      </ScrollView>
      <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ flexDirection: "row", flexWrap: "wrap", padding: 6 }}>
        {tab === "stickers" && onSticker
          ? STICKERS.map((s) => (
            <Pressable key={s.id} onPress={() => onSticker(stickerText(s))} accessibilityLabel={`Sticker ${s.label ?? s.emoji}`} style={{ width: "25%", alignItems: "center", justifyContent: "center", padding: 4, height: 78 }}>
              <StickerView s={s} small />
            </Pressable>
          ))
          : list.map((e) => (
            <Pressable key={e} onPress={() => pick(e)} style={{ width: "12.5%", alignItems: "center", paddingVertical: 6 }}>
              <Text style={{ fontSize: 26 }}>{e}</Text>
            </Pressable>
          ))}
      </ScrollView>
      {tab === "stickers" && <T muted size={11.5} style={{ paddingHorizontal: 10, paddingBottom: 6 }}>Tap a sticker to send it.</T>}
    </View>
  );
}

const formatTools = [
  { mark: "*", label: "Bold", icon: "format-bold" },
  { mark: "_", label: "Italic", icon: "format-italic" },
  { mark: "~", label: "Strikethrough", icon: "format-strikethrough-variant" },
  { mark: "`", label: "Monospace", icon: "code-tags" },
  { mark: "> ", label: "Quote", icon: "format-quote-close" },
  { mark: "- ", label: "Bulleted list", icon: "format-list-bulleted" },
] as const;

export function FormatBar({ onFormat }: { onFormat: (mark: string) => void }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", alignSelf: "center", maxWidth: "100%", marginBottom: 6,
      padding: 3, borderRadius: 26, backgroundColor: c.input, borderWidth: 1, borderColor: c.border }}>
      {formatTools.map(({ mark, label, icon }) => (
        <View key={mark} style={{ flexDirection: "row", alignItems: "center", flexShrink: 1 }}>
          {mark === "> " && <View style={{ width: 1, height: 20, marginHorizontal: 4, backgroundColor: c.borderStrong }} />}
          <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={() => onFormat(mark)}
            style={({ pressed }) => ({
              width: 44, height: 44, flexShrink: 1, borderRadius: 22, alignItems: "center", justifyContent: "center",
              backgroundColor: pressed ? c.accentSoft : "transparent",
            })}>
            {({ pressed }) => <MaterialCommunityIcons name={icon} size={22} color={pressed ? c.accentStrong : c.text} />}
          </Pressable>
        </View>
      ))}
    </View>
  );
}
