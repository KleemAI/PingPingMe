import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "@/lib/theme";
import { storage } from "@/lib/storage";
import type { OfficeKind } from "@/lib/office";
import { OFFICE_TIPS, tipKey } from "@/lib/officeTips";
import { T } from "@/components/ui";

/** The first-time "how it works" tip for an Office file kind; "Got it" hides it for good (on this phone). */
export function OfficeTip({ kind }: { kind: OfficeKind }) {
  const { c } = useTheme();
  const tip = OFFICE_TIPS[kind];
  const [show, setShow] = useState(false);
  useEffect(() => {
    let live = true;
    if (tip) storage.get(tipKey(kind)).then((v) => { if (live) setShow(!v); }).catch(() => { if (live) setShow(true); });
    return () => { live = false; };
  }, [kind, tip]);
  if (!show || !tip) return null;
  const hide = () => { setShow(false); void storage.set(tipKey(kind), "1").catch(() => {}); };
  return (
    <View accessibilityRole="summary" style={{ flexDirection: "row", alignItems: "flex-start", gap: 10, paddingHorizontal: 14, paddingVertical: 10, backgroundColor: c.accentSoft, borderBottomWidth: 1, borderColor: c.border }}>
      <Ionicons name="bulb-outline" size={20} color={c.accentStrong} style={{ marginTop: 1 }} />
      <T size={13.5} style={{ flex: 1, lineHeight: 19 }}>{tip.phone}</T>
      <Pressable onPress={hide} hitSlop={8} accessibilityLabel="Got it, hide the tip" style={{ paddingHorizontal: 6, paddingVertical: 2 }}>
        <T size={13.5} weight="700" color={c.accentStrong}>Got it</T>
      </Pressable>
    </View>
  );
}
