import { useCallback } from "react";
import { Pressable, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Sheet, T } from "@/components/ui";
import { CustomRingtoneRow, type RingtoneSelection } from "@/components/CustomRingtoneRow";
import { useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { previewTodoRingtone, stopTodoRingtonePreview } from "@/lib/reminderVoice";
import { TODO_RINGTONES } from "@/lib/todoRingtone";

type BuiltIn = keyof typeof TODO_RINGTONES;
const options = Object.keys(TODO_RINGTONES) as BuiltIn[];

/** Without a selection, every row only plays a sample. */
export function TodoRingtoneList({ selection }: { selection?: RingtoneSelection }) {
  const { c } = useTheme();
  const { toast } = useStore();
  useFocusEffect(useCallback(() => stopTodoRingtonePreview, []));
  const renderOption = (id: BuiltIn) => {
    const label = TODO_RINGTONES[id].label;
    const selected = selection?.value === id;
    const play = async () => {
      if (!await previewTodoRingtone(id)) toast("Couldn’t play the ringtone preview.", "error");
    };
    if (!selection) {
      return (
        <Pressable key={id} accessibilityRole="button" accessibilityLabel={`Preview ${label}`} onPress={play}
          style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", minHeight: 48, paddingHorizontal: 14,
            borderRadius: 12, borderWidth: 1, borderColor: c.border, backgroundColor: pressed ? c.accentSoft : c.card })}>
          <T weight="600" style={{ flex: 1 }}>{label}</T>
          <Ionicons name="play-outline" size={20} color={c.accentStrong} />
        </Pressable>
      );
    }
    return (
      <View key={id} style={{ flexDirection: "row", alignItems: "center", borderRadius: 12, borderWidth: 1, borderColor: c.border, backgroundColor: selected ? c.accentSoft : c.card }}>
        <Pressable accessibilityRole="radio" accessibilityState={{ checked: selected }} onPress={() => selection.onChange(id)}
          style={{ flex: 1, minHeight: 48, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12 }}>
          <Ionicons name={selected ? "radio-button-on" : "radio-button-off"} size={20} color={selected ? c.accentStrong : c.muted} />
          <T weight="600">{label}</T>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={`Preview ${label}`} onPress={play}
          style={{ minWidth: 48, minHeight: 48, alignItems: "center", justifyContent: "center" }}>
          <Ionicons name="play-outline" size={20} color={c.accentStrong} />
        </Pressable>
      </View>
    );
  };
  return (
    <View style={{ gap: 8 }}>
      <CustomRingtoneRow selection={selection} />
      {options.map(renderOption)}
    </View>
  );
}

export function TodoRingtonePicker({ open, onClose, value, onChange }: RingtoneSelection & {
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} title="To-Do ringtone">
      {open && <TodoRingtoneList selection={{ value, onChange }} />}
    </Sheet>
  );
}
