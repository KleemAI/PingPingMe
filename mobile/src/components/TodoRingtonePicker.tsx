import { Pressable, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Sheet, T } from "@/components/ui";
import { useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { previewTodoRingtone } from "@/lib/reminderVoice";
import { TODO_RINGTONE_CATEGORIES, TODO_RINGTONES, type TodoRingtone } from "@/lib/todoRingtone";

const options = Object.keys(TODO_RINGTONES) as TodoRingtone[];

export function TodoRingtonePicker({ open, onClose, value, onChange }: {
  open: boolean;
  onClose: () => void;
  value: TodoRingtone;
  onChange: (value: TodoRingtone) => void;
}) {
  const { c } = useTheme();
  const { toast } = useStore();
  const renderOption = (id: TodoRingtone) => {
    const label = TODO_RINGTONES[id].label;
    const selected = value === id;
    return (
      <View key={id} style={{ flexDirection: "row", alignItems: "center", borderRadius: 12, borderWidth: 1, borderColor: c.border, backgroundColor: selected ? c.accentSoft : c.card }}>
        <Pressable accessibilityRole="radio" accessibilityState={{ checked: selected }} onPress={() => onChange(id)}
          style={{ flex: 1, minHeight: 48, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12 }}>
          <Ionicons name={selected ? "radio-button-on" : "radio-button-off"} size={20} color={selected ? c.accentStrong : c.muted} />
          <T weight="600">{label}</T>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={`Preview ${label}`} onPress={() => {
          if (!previewTodoRingtone(id)) toast("Couldn’t play the ringtone preview.", "error");
        }} style={{ minWidth: 48, minHeight: 48, alignItems: "center", justifyContent: "center" }}>
          <Ionicons name="play-outline" size={20} color={c.accentStrong} />
        </Pressable>
      </View>
    );
  };
  return (
    <Sheet open={open} onClose={onClose} title="To-Do ringtone">
      {TODO_RINGTONE_CATEGORIES.map((category) => (
        <View key={category} style={{ gap: 8 }}>
          <View accessibilityRole="header"><T muted weight="700" size={13}>{category}</T></View>
          {options.filter((id) => {
            const tone = TODO_RINGTONES[id];
            return ("category" in tone ? tone.category : "Classic") === category;
          }).map(renderOption)}
        </View>
      ))}
    </Sheet>
  );
}
