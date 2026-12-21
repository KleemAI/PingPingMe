import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { TextInput } from "@/components/Typography";
import { Ionicons, MaterialCommunityIcons } from "@expo/vector-icons";
import { useTheme } from "@/lib/theme";
import { T } from "@/components/ui";

export type FindOptions = { query: string; matchCase: boolean; wholeWord: boolean };

/**
 * Find & replace for Office files on the phone (like Word's Find and Replace): type a word, step through the matches,
 * replace one or all. The file's editor does the searching; this panel says what to look for and shows "2 of 5".
 */
export function FindPanel({ count, at, lastReplaced, canUndo, onFind, onStep, onReplace, onReplaceAll, onUndo, onClose }: {
  count: number; at: number; lastReplaced: number | null; canUndo: boolean;
  onFind: (o: FindOptions) => void; onStep: (dir: 1 | -1) => void;
  onReplace: (withText: string) => void; onReplaceAll: (withText: string) => void; onUndo: () => void; onClose: () => void;
}) {
  const { c } = useTheme();
  const [query, setQuery] = useState("");
  const [withText, setWith] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  useEffect(() => { onFind({ query, matchCase, wholeWord }); }, [query, matchCase, wholeWord]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onFind({ query: "", matchCase: false, wholeWord: false }), []); // eslint-disable-line react-hooks/exhaustive-deps

  const field = { flex: 1, height: 40, borderWidth: 1, borderColor: c.border, borderRadius: 10, paddingHorizontal: 10, color: c.text, backgroundColor: c.screen, fontSize: 15 };
  const status = !query ? "" : count === 0 ? "No results" : `${at + 1} of ${count}`;

  return (
    <View style={{ padding: 10, gap: 8, backgroundColor: c.card, borderBottomWidth: 1, borderColor: c.border }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <TextInput value={query} onChangeText={setQuery} placeholder="Find" placeholderTextColor={c.muted} autoFocus autoCapitalize="none" autoCorrect={false}
          returnKeyType="search" onSubmitEditing={() => onStep(1)} style={field} accessibilityLabel="Find" />
        <T muted size={12} style={{ minWidth: 62, textAlign: "center" }}>{status}</T>
        <Icon name="chevron-up" label="Previous match" onPress={() => onStep(-1)} disabled={!count} />
        <Icon name="chevron-down" label="Next match" onPress={() => onStep(1)} disabled={!count} />
        <Icon name="close" label="Close find" onPress={onClose} />
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <TextInput value={withText} onChangeText={setWith} placeholder="Replace with" placeholderTextColor={c.muted} autoCapitalize="none" autoCorrect={false}
          style={field} accessibilityLabel="Replace with" />
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <Toggle on={matchCase} label="Match case" text="Aa" onPress={() => setMatchCase((v) => !v)} />
        <Toggle on={wholeWord} label="Whole words only" text="Whole word" onPress={() => setWholeWord((v) => !v)} />
        <View style={{ flex: 1 }} />
        <Btn title="Replace" onPress={() => onReplace(withText)} disabled={!count} />
        <Btn title="Replace all" onPress={() => onReplaceAll(withText)} disabled={!count} primary />
      </View>
      {(lastReplaced !== null || canUndo) && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          {lastReplaced !== null && <T muted size={12.5} style={{ flex: 1 }}>{lastReplaced === 0 ? "Nothing to replace" : `Replaced ${lastReplaced}`}</T>}
          {canUndo && (
            <Pressable onPress={onUndo} accessibilityLabel="Undo the last replace" style={{ flexDirection: "row", alignItems: "center", gap: 4, padding: 4 }}>
              <MaterialCommunityIcons name="undo" size={18} color={c.accentStrong} /><T size={13} color={c.accentStrong} weight="600">Undo</T>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

const Icon = ({ name, label, onPress, disabled, on }: { name: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; disabled?: boolean; on?: boolean }) => {
  const { c } = useTheme();
  return (
  <Pressable onPress={onPress} disabled={disabled} accessibilityLabel={label} hitSlop={4}
    style={{ padding: 7, borderRadius: 8, opacity: disabled ? 0.35 : 1, backgroundColor: on ? c.accentSoft : "transparent" }}>
    <Ionicons name={name} size={20} color={on ? c.accentStrong : c.text} />
  </Pressable>
  );
};
const Toggle = ({ on, label, text, onPress }: { on: boolean; label: string; text: string; onPress: () => void }) => {
  const { c } = useTheme();
  return (
  <Pressable onPress={onPress} accessibilityLabel={label} accessibilityState={{ selected: on }}
    style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, borderWidth: 1, borderColor: on ? c.accent : c.border, backgroundColor: on ? c.accentSoft : "transparent" }}>
    <T size={12.5} weight={on ? "700" : "500"} color={on ? c.accentStrong : c.text}>{text}</T>
  </Pressable>
  );
};
const Btn = ({ title, onPress, primary, disabled }: { title: string; onPress: () => void; primary?: boolean; disabled?: boolean }) => {
  const { c } = useTheme();
  return (
  <Pressable onPress={onPress} disabled={disabled}
    style={({ pressed }) => ({ height: 38, paddingHorizontal: 14, borderRadius: 10, justifyContent: "center", opacity: disabled ? 0.4 : pressed ? 0.8 : 1, backgroundColor: primary ? c.accentStrong : "transparent", borderWidth: primary ? 0 : 1, borderColor: c.border })}>
    <T size={14} weight="600" color={primary ? "#fff" : c.text}>{title}</T>
  </Pressable>
  );
};
