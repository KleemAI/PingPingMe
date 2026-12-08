import { useState } from "react";
import { Pressable, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "@/lib/theme";
import { useStore } from "@/lib/store";
import { useTodoLock } from "@/lib/useTodoLock";
import { useNotesPasswordKdf } from "@/lib/useNotesPasswordKdf";
import { TODO_MIN_PASSWORD, lockedText } from "@/lib/todoLock";
import { Button, Input, Sheet, T } from "./ui";

const errText = (x: unknown, fallback: string) => (x instanceof Error ? x.message : fallback);
/** a new password + its repeat: an error text, or "" when fine */
const newPwError = (a: string, b: string) => (a.length < TODO_MIN_PASSWORD ? `At least ${TODO_MIN_PASSWORD} characters` : a !== b ? "The two passwords don't match" : "");

function Warning({ children }: { children: React.ReactNode }) {
  const { c } = useTheme();
  return (
    <View style={{ flexDirection: "row", gap: 10, backgroundColor: c.note, borderColor: c.noteBorder, borderWidth: 1, borderRadius: 12, padding: 12 }}>
      <Ionicons name="warning-outline" size={20} color={c.noteText} />
      <View style={{ flex: 1, gap: 4 }}>{children}</View>
    </View>
  );
}
function Check({ on, set, children }: { on: boolean; set: (v: boolean) => void; children: string }) {
  const { c } = useTheme();
  return (
    <Pressable onPress={() => set(!on)} accessibilityRole="checkbox" accessibilityState={{ checked: on }} style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
      <Ionicons name={on ? "checkbox" : "square-outline"} size={22} color={c.accentStrong} />
      <T size={13.5} style={{ flex: 1 }}>{children}</T>
    </Pressable>
  );
}

/** Create the Notes password (first time) — with a clear warning about forgetting it. */
function CreatePassword({ onDone }: { onDone: () => void | Promise<void> }) {
  const { c } = useTheme();
  const lk = useTodoLock("none");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const go = async () => {
    if (busy) return;
    const bad = newPwError(pw, pw2);
    if (bad || !sure) return setErr(bad);
    setBusy(true); setErr("");
    try { await lk.create(pw); await onDone(); } catch (x) { setErr(errText(x, "Couldn't create it")); } finally { setBusy(false); }
  };
  return (
    <>
      <Warning>
        <T size={13.5} color={c.noteText}>Make a <T size={13.5} weight="700" color={c.noteText}>Notes password</T> (not your login password). What you lock is encrypted on your phone with it — other people in the app can’t read it.</T>
        <T size={13.5} weight="700" color={c.noteText}>If you forget it, you can set a new one with a code sent to your email — your locked to-dos are kept.</T>
        <T size={12} color={c.noteText}>Dates and times stay readable so reminders can ring (as “🔒 To-Do reminder”). Photos in notes aren't encrypted.</T>
      </Warning>
      <Input label="New Notes password" value={pw} onChangeText={setPw} secureTextEntry autoFocus autoCapitalize="none" autoComplete="new-password" />
      <Input label="Repeat it" value={pw2} onChangeText={setPw2} secureTextEntry autoCapitalize="none" autoComplete="new-password" />
      <Check on={sure} set={setSure}>I understand: I need this password to open what I lock (if I forget it, I can set a new one with an email code).</Check>
      {!!err && <T size={13.5} color={c.danger}>{err}</T>}
      {busy && <T muted size={12.5}>Setting up — this takes a few seconds…</T>}
      <Button icon="key-outline" title={busy ? "Please wait…" : "Create password"} disabled={busy || !pw || !pw2 || !sure} onPress={go} />
    </>
  );
}

/** Asks for the Notes password to open locked lists (or creates it, the first time). `then` runs once it's open. */
/** `lock`: the password is asked to lock something (save a locked to-do, lock a list) — the sheet says Lock, not Unlock */
export function TodoUnlock({ open, onClose, then, beforeClose, lock }: { open: boolean; onClose: () => void; then?: () => Promise<void>; beforeClose?: () => Promise<void>; lock?: boolean }) {
  const { c } = useTheme();
  const lk = useTodoLock("none");
  const [pw, setPw] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [forgot, setForgot] = useState(false);
  const { worker, deriveKey } = useNotesPasswordKdf(open && lk.hasPassword && !forgot);
  const close = () => { setPw(""); setErr(""); setForgot(false); onClose(); };
  const done = async () => {
    await beforeClose?.();
    close();
    then?.().catch(() => {});
  };
  const go = async () => {
    if (!pw || busy) return;
    setBusy(true); setErr("");
    try { if (await lk.unlock(pw, deriveKey)) await done(); else setErr("Wrong Notes password. Use the Notes password you made (not your login password) — the newest one if you used Forgot password. Forgot it? Tap “Forgot password?”: your locked to-dos are kept."); } catch (x) { setErr(errText(x, beforeClose ? "Could not save the note" : "Couldn't unlock")); } finally { setBusy(false); }
  };
  if (forgot) return <TodoPasswordSettings open={open} onClose={close} onSaved={() => then?.().catch(() => {})} start="forgot" />;
  return (
    <Sheet open={open} onClose={close} title={!lk.hasPassword ? "Create a Notes password" : lock ? "Lock with your Notes password" : "Enter your Notes password"}>
      {worker}
      {!lk.hasPassword ? <CreatePassword onDone={done} /> : (
        <>
          <T muted size={13.5}>{lock ? "Enter your Notes password to lock it. Only this password opens it later." : "It opens what you locked. It locks again as soon as you close it."}</T>
          <Input label="Notes password" value={pw} onChangeText={setPw} secureTextEntry autoFocus autoCapitalize="none" autoComplete="current-password" onSubmitEditing={() => { go().catch(() => {}); }} />
          {!!err && <T size={13.5} color={c.danger}>{err}</T>}
          {busy && <T muted size={12.5}>{lock ? "Locking" : "Unlocking"} — this takes a few seconds…</T>}
          <Button icon={lock ? "lock-closed-outline" : "lock-open-outline"} title={busy ? "Please wait…" : lock ? "Lock" : "Unlock"} disabled={busy || !pw} onPress={go} />
          <Pressable onPress={() => setForgot(true)} style={{ alignSelf: "center", padding: 6 }}><T size={13.5} color={c.accentStrong}>Forgot password?</T></Pressable>
        </>
      )}
    </Sheet>
  );
}

/** Notes password settings: create it, or forgot it (code from your email + a new password — what was locked is deleted). */
export function TodoPasswordSettings({ open, onClose, onSaved, start }: { open: boolean; onClose: () => void; onSaved?: () => void; start?: "forgot" }) {
  const { c } = useTheme();
  const { toast } = useStore();
  const lk = useTodoLock("none");
  const [mode, setMode] = useState<"menu" | "forgot">(start ?? "menu");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState<{ email?: string; devCode?: string } | null>(null);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const lockedAll = lockedText(lk.lockedListCount, lk.lockedTodoCount, lk.lockedNoteCount);
  // with the key backup on the server, "forgot" keeps everything; without it (an old password) what was locked is deleted
  const [noBackup, setNoBackup] = useState(false);
  const deletes = !!lockedAll && (!lk.hasBackup || noBackup);
  const close = () => {
    setMode(start ?? "menu"); setPw(""); setPw2(""); setCode(""); setSent(null); setSure(false); setErr(""); setNoBackup(false);
    onClose();
  };
  const send = async () => {
    setErr("");
    try {
      const r = await lk.sendCode();
      setSent({ email: r.email, devCode: r.devCode });
      if (r.sent === false) toast("A code was just sent — check your email (you can ask for a new one in a minute)");
    } catch { /* toast shown */ }
  };
  const go = async () => {
    if (busy) return; // already saving (a second tap would use the email code twice)
    const bad = newPwError(pw, pw2) || (code.length !== 6 ? "Enter the 6-digit code from the email" : "") || (deletes && !sure ? "Tick the box to confirm" : "");
    if (bad) return setErr(bad);
    setBusy(true); setErr("");
    try {
      if (!deletes) {
        if (!(await lk.recover(code, pw))) {
          // no backup after all: only a reset is left (it deletes what was locked), so ask first
          if (lockedAll) { setNoBackup(true); setErr("There's no backup of your key, so a new password deletes what you locked. Tick the box to go ahead."); return; }
          await lk.reset(code, pw);
        }
      } else await lk.reset(code, pw);
      close();
      onSaved?.();
    } catch (x) { setErr(errText(x, "Couldn't save it")); } finally { setBusy(false); }
  };
  const title = !lk.hasPassword ? "Create a Notes password" : mode === "forgot" ? "Forgot Notes password" : "Notes password";
  return (
    <Sheet open={open} onClose={close} title={title}>
      {!lk.hasPassword ? <CreatePassword onDone={close} /> : mode === "menu" ? (
        <>
          <T muted size={13.5}>Use your Notes password to lock notes and open items you previously locked. {lockedAll ? `Locked now: ${lockedAll}.` : "Nothing is locked yet."}</T>
          <Button variant="outline" icon="key-outline" title="Forgot password?" onPress={() => setMode("forgot")} />
        </>
      ) : (
        <>
          {mode === "forgot" && (
            <Warning>
              <T size={13.5} color={c.noteText}>We'll email you a code to set a new Notes password.</T>
              {deletes ? <T size={13.5} weight="700" color={c.noteText}>Your {lockedAll} will be deleted — they can't be opened without the old password.</T>
                : lockedAll ? <T size={13.5} weight="700" color={c.noteText}>Your {lockedAll} stay as they are — only the password changes.</T> : null}
            </Warning>
          )}
          <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
            <View style={{ flex: 1 }}><Input label="Code from your email" value={code} onChangeText={(v) => setCode(v.replace(/\D/g, "").slice(0, 6))} keyboardType="number-pad" placeholder="6 digits" /></View>
            <Button small variant="outline" title={sent ? "Send again" : "Send code"} onPress={send} />
          </View>
          {!!sent?.email && <T muted size={12.5}>Sent to {sent.email}. It works for 15 minutes.</T>}
          {!!sent?.devCode && <T muted size={12}>Testing: the server has no email set up, so here is the code — {sent.devCode}</T>}
          <Input label="New Notes password" value={pw} onChangeText={setPw} secureTextEntry autoCapitalize="none" autoComplete="new-password" />
          <Input label="Repeat it" value={pw2} onChangeText={setPw2} secureTextEntry autoCapitalize="none" autoComplete="new-password" />
          {mode === "forgot" && deletes && <Check on={sure} set={setSure}>{`Delete my ${lockedAll} and set the new password.`}</Check>}
          {!!err && <T size={13.5} color={c.danger}>{err}</T>}
          {busy && <T muted size={12.5}>Saving — this takes a few seconds…</T>}
          <Button variant={mode === "forgot" && deletes ? "danger" : "primary"} title={busy ? "Please wait…" : "Set new password"} disabled={busy} onPress={go} />
          {!start && <Button variant="ghost" title="Back" onPress={() => { setMode("menu"); setErr(""); }} />}
        </>
      )}
    </Sheet>
  );
}
