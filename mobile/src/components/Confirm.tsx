import { useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "@/lib/theme";
import { Avatar, T } from "./ui";
import type { callConfirmation } from "@/shared/calls";
import { ModalSafeArea } from "./ModalSafeArea";

type IconName = keyof typeof Ionicons.glyphMap;
export type ConfirmOptions = {
  call?: ReturnType<typeof callConfirmation>["call"];
  title: string;
  message?: string;
  ok?: string; // button text (default "OK")
  cancel?: string | null; // null = no cancel button (a notice)
  danger?: boolean; // red button and icon (delete, sign out…)
  matchActionStyle?: boolean;
  confirmFirst?: boolean;
  icon?: IconName;
};
type Open = ConfirmOptions & { resolve: (ok: boolean) => void };

let show: ((o: Open) => void) | null = null;

/**
 * App-styled confirmation box (instead of the phone's plain alert). `await confirm({ title, message, ok, danger })`
 * → true when the person taps the main button. Needs <ConfirmHost /> once at the root of the app.
 */
export function confirm(o: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    if (!show) {
      // not mounted (e.g. a test) — fall back to the browser's box on web, otherwise say yes only for plain notices
      resolve(typeof window !== "undefined" && typeof window.confirm === "function" ? window.confirm(o.message ? `${o.title}\n\n${o.message}` : o.title) : o.cancel === null);
      return;
    }
    show({ ...o, resolve });
  });
}
/** A message with just an OK button. */
export const notice = (title: string, message?: string, icon: IconName = "information-circle") => confirm({ title, message, cancel: null, icon }).then(() => undefined);

export function ConfirmHost() {
  const { c } = useTheme();
  const [open, setOpen] = useState<Open | null>(null);
  useEffect(() => { show = setOpen; return () => { show = null; }; }, []);
  const done = (ok: boolean) => { open?.resolve(ok); setOpen(null); };
  const color = open?.danger ? c.danger : c.accentStrong;
  const mainActionStyle = ({ pressed }: { pressed: boolean }) => ({
    flex: 1, minHeight: 48, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 16,
    alignItems: "center" as const, justifyContent: "center" as const,
    backgroundColor: open?.danger ? c.card : c.primary, opacity: pressed ? 0.85 : 1,
    borderWidth: 1, borderColor: open?.danger ? c.danger : c.primary,
  });
  const mainActionText = open?.danger ? c.danger : c.onPrimary;
  const call = open?.call;
  const callIcon = call?.media === "video" ? "videocam" : "call";
  const mainAction = (
    <Pressable onPress={() => done(true)} accessibilityRole="button" style={state => [mainActionStyle(state), call && { borderRadius: 26, minHeight: 52, flexDirection: "row", gap: 8 }]}>
      {call && <Ionicons accessible={false} name={callIcon} size={19} color={mainActionText} />}
      <T size={15.5} weight="700" color={mainActionText} style={{ textAlign: "center", flexShrink: 1 }}>{open?.ok ?? "OK"}</T>
    </Pressable>
  );
  const icon: IconName = open?.icon ?? (open?.danger ? "trash-outline" : open?.cancel === null ? "information-circle" : "help-circle-outline");
  return (
    <Modal visible={!!open} transparent animationType="fade" onRequestClose={() => done(false)} statusBarTranslucent>
      <ModalSafeArea style={{ backgroundColor: "rgba(0,0,0,0.6)" }}>
      <Pressable accessible={false} onPress={() => done(false)} style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 18 }}>
        {open && (
          <Pressable accessible={false} onPress={() => {}} accessibilityViewIsModal
            style={{ width: "100%", maxWidth: 380, backgroundColor: c.card, maxHeight: "95%", borderRadius: 24, borderWidth: 1, borderColor: c.border,
              paddingTop: 26, paddingHorizontal: 22, paddingBottom: 18, alignItems: "center", gap: 10, elevation: 12 }}>
            <ScrollView style={{flexShrink:1,alignSelf:"stretch"}} contentContainerStyle={{alignItems:"center",gap:8}}>
            {call ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 16, width: "100%" }}>
                <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                  <Avatar name={open.title} photo={call.photo} size={60} icon={call.group ? "people" : undefined} />
                  <View style={{ position: "absolute", bottom: -2, right: -3, width: 26, height: 26, borderRadius: 13,
                    backgroundColor: c.primary, borderWidth: 2, borderColor: c.card, alignItems: "center", justifyContent: "center" }}>
                    <Ionicons name={callIcon} size={14} color={c.onPrimary} />
                  </View>
                </View>
                <View style={{ flex: 1, gap: 4 }}>
                  <T size={20} weight="700">{open.title}</T>
                  <T size={15} muted>{open.message}</T>
                </View>
              </View>
            ) : <>
              <View style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: c.card2, alignItems: "center", justifyContent: "center", marginBottom: 4 }}>
                <Ionicons name={icon} size={30} color={color} />
              </View>
              <T size={19} weight="700" style={{ textAlign: "center" }}>{open.title}</T>
              {!!open.message && <T size={14.5} muted style={{ textAlign: "center", lineHeight: 21 }}>{open.message}</T>}
            </>}
            </ScrollView>
            <View style={{ flexDirection: "row", gap: 10, marginTop: call ? 16 : 12, alignSelf: "stretch" }}>
              {open.confirmFirst && mainAction}
              {open.cancel !== null && (
                <Pressable onPress={() => done(false)} accessibilityRole="button"
                  style={open.matchActionStyle ? mainActionStyle : ({ pressed }) => ({ flex: 1, minHeight: call ? 52 : 48, borderRadius: call ? 26 : 16, alignItems: "center", justifyContent: "center", backgroundColor: pressed ? c.accentSoft : c.card2, borderWidth: 1, borderColor: c.border })}>
                  <T size={15.5} weight={open.matchActionStyle ? "700" : "600"} color={open.matchActionStyle ? mainActionText : undefined}>{open.cancel ?? "Cancel"}</T>
                </Pressable>
              )}
              {!open.confirmFirst && mainAction}
            </View>
          </Pressable>
        )}
      </Pressable>
      </ModalSafeArea>
    </Modal>
  );
}
