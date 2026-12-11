import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { ScreenKeyboardAvoidingView } from "@/components/ScreenKeyboardAvoidingView";
import { Redirect, router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useStore } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { tidyUsername, usernameProblem, USERNAME_MAX } from "@/lib/username";
import type { UsernameCheck } from "@/lib/types";
import { Avatar, Button, T } from "@/components/ui";
import { Glows, useGlass } from "@/components/p2p/glass";

/** Waiting this long after the last key press before asking the server (the database is far away). */
const DEBOUNCE_MS = 450;

type Status =
  | { kind: "idle" } // the username they have now, nothing to check
  | { kind: "checking" }
  | { kind: "free" }
  | { kind: "bad"; error: string; suggestions: string[] };

/**
 * "Claim your username" — shown once after sign-up (index.tsx sends new accounts here).
 * The random one we gave them (kusamaburrito2422): keep it, or Edit to pick their own. While they type: free or not;
 * when taken, "@Orange is taken" and free names close to it to tap.
 */
export default function ClaimUsername() {
  const { c } = useTheme();
  const g = useGlass();
  const insets = useSafeAreaInsets();
  const { state, token, api, refresh } = useStore();
  const me = state?.me;
  const initial = me?.username ?? "";
  const [value, setValue] = useState(initial);
  const [editing, setEditing] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const asked = useRef(0); // only the newest answer counts
  const known = useRef(""); // a suggestion they tapped: the server just said it's free
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);

  useEffect(() => { if (initial && !value) setValue(initial); }, [initial]); // eslint-disable-line react-hooks/exhaustive-deps

  const post = async (type: string, payload: Record<string, unknown>) => {
    try {
      const res = await api("/api/v1/actions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type, payload }) });
      const data = await res.json().catch(() => ({}));
      return { ok: res.ok, result: data.result, error: data.error as string | undefined, suggestions: data.suggestions as string[] | undefined };
    } catch {
      return { ok: false, result: undefined, error: "No connection to the server", suggestions: undefined };
    }
  };

  // format here, availability on the server — debounced, one request
  useEffect(() => {
    if (!editing) return;
    const u = value;
    if (u === initial) return setStatus({ kind: "idle" });
    if (u === known.current) return setStatus({ kind: "free" });
    const problem = usernameProblem(u);
    if (problem) return setStatus({ kind: "bad", error: problem, suggestions: [] });
    setStatus({ kind: "checking" });
    const n = ++asked.current;
    const t = setTimeout(async () => {
      const r = await post("username.check", { username: u });
      if (n !== asked.current) return;
      const check = r.result as UsernameCheck | undefined;
      if (!r.ok || !check) return setStatus({ kind: "bad", error: r.error ?? "Couldn't check that name", suggestions: [] });
      setStatus(check.available ? { kind: "free" } : { kind: "bad", error: check.error ?? `@${u} is taken`, suggestions: check.suggestions });
    }, DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [value, editing, initial]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!token) return <Redirect href="/login" />;
  if (me && me.usernameClaimed !== false) return <Redirect href="/" />;

  const take = (s: string) => { asked.current++; known.current = s; setValue(s); setStatus({ kind: "free" }); setErr(""); };
  const cancel = () => { asked.current++; setValue(initial); setEditing(false); setStatus({ kind: "idle" }); setErr(""); };
  const canGo = !!value && !busy && (status.kind === "idle" || status.kind === "free");

  const claim = async () => {
    if (!canGo) return;
    setBusy(true); setErr("");
    const r = await post("username.claim", { username: value });
    if (r.ok) {
      await refresh(); // me.usernameClaimed is true now → index sends them home
      setBusy(false);
      router.replace("/");
      return;
    }
    setBusy(false);
    setEditing(true);
    if (r.suggestions?.length) setStatus({ kind: "bad", error: r.error ?? `@${value} is taken`, suggestions: r.suggestions });
    else setErr(r.error ?? "Couldn't save your username");
  };

  const statusLine =
    status.kind === "free" ? <T size={12.5} color={c.success}>@{value} is available</T>
    : status.kind === "bad" ? <T size={12.5} color={c.danger}>{status.error}</T>
    : status.kind === "checking" ? <T size={12.5} muted>Checking…</T>
    : <T size={12.5} muted>Letters, numbers, _ and . — 3 to 30 characters</T>;

  return (
    <ScreenKeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={{ flex: 1, backgroundColor: c.screen }}>
      <Glows />
      <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: 20, paddingTop: insets.top + 20, paddingBottom: insets.bottom + 20 }} keyboardShouldPersistTaps="handled">
        <View style={{ alignItems: "center", marginBottom: 22, gap: 6 }}>
          <Text style={{ color: c.text, fontSize: 26, fontWeight: "800", textAlign: "center", letterSpacing: -0.3 }}>Claim your username{"\n"}to get started</Text>
          <T muted size={14} style={{ textAlign: "center" }}>Keep it or edit it — people can find you by it</T>
        </View>

        <View style={{ backgroundColor: g.card, backgroundImage: g.sheen, borderRadius: 24, borderWidth: 1, borderColor: g.border, boxShadow: g.cardShadow, padding: 18, gap: 12 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
            <Avatar name={me?.name || value || "?"} size={58} />
            <View style={{ flex: 1, gap: 2 }}>
              <T muted size={13}>Your username</T>
              {!editing && <T weight="700" size={19} numberOfLines={1}>{value}</T>}
            </View>
            {!editing ? (
              <Pressable onPress={() => { setEditing(true); setTimeout(() => input.current?.focus(), 50); }} hitSlop={6}
                style={{ flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: g.field, borderWidth: 1, borderColor: g.fieldBorder, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 }}>
                <Ionicons name="pencil-outline" size={15} color={c.text} />
                <T size={14} weight="600">Edit</T>
              </Pressable>
            ) : (
              <Pressable onPress={cancel} hitSlop={10} accessibilityLabel="Cancel editing" style={{ padding: 6 }}>
                <Ionicons name="close" size={20} color={c.muted} />
              </Pressable>
            )}
          </View>

          {editing && (
            <View style={{ gap: 8 }}>
              <View style={{ flexDirection: "row", alignItems: "center", backgroundColor: g.field, borderWidth: 1, borderColor: status.kind === "bad" ? c.danger : g.fieldBorder, borderRadius: 14, paddingHorizontal: 12 }}>
                <T muted size={16}>@</T>
                <TextInput ref={input} value={value} onChangeText={(v) => { setValue(tidyUsername(v)); setErr(""); }}
                  autoCapitalize="none" autoCorrect={false} autoComplete="username" maxLength={USERNAME_MAX} returnKeyType="done" onSubmitEditing={claim}
                  placeholderTextColor={c.muted} style={{ flex: 1, color: c.text, fontSize: 16, paddingVertical: 12, paddingHorizontal: 6 }} />
                {status.kind === "checking" && <ActivityIndicator size="small" color={c.muted} />}
                {status.kind === "free" && <Ionicons name="checkmark-circle" size={20} color={c.success} />}
              </View>
              {statusLine}
              {status.kind === "bad" && status.suggestions.length > 0 && (
                <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                  <T muted size={12.5}>Try:</T>
                  {status.suggestions.map((s) => (
                    <Pressable key={s} onPress={() => take(s)} style={{ backgroundColor: g.field, borderWidth: 1, borderColor: g.fieldBorder, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 }}>
                      <T size={13} weight="600" color={c.accentStrong}>@{s}</T>
                    </Pressable>
                  ))}
                </View>
              )}
            </View>
          )}
        </View>

        {!!err && <Text style={{ color: c.danger, fontSize: 13.5, marginTop: 12 }}>{err}</Text>}
        <View style={{ marginTop: 18 }}>
          <Button title={busy ? "Saving…" : "Continue"} onPress={claim} disabled={!canGo} />
        </View>
      </ScrollView>
    </ScreenKeyboardAvoidingView>
  );
}
