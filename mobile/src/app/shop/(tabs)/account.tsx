import { useState } from "react";
import { Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { router } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useCustomer } from "@/lib/store";
import { useTheme } from "@/lib/theme";
import { Avatar, Button, Card, Input, Pill, Row, T, type IconName } from "@/components/ui";
import { ScrollPad } from "@/components/ScrollPad";
import { StorageCard } from "@/components/StorageCard";
import { confirm } from "@/components/Confirm";

function AccountLink({ icon, title, subtitle, onPress }: { icon: IconName; title: string; subtitle?: string; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityHint={subtitle} onPress={onPress} style={({ pressed }) => [styles.link, { borderColor: c.border, backgroundColor: pressed ? c.card2 : "transparent" }]}>
      <View style={[styles.linkIcon, { backgroundColor: c.accentSoft }]}><Ionicons name={icon} color={c.accentStrong} size={18} /></View>
      <View style={[styles.linkText, styles.linkBody]}>
        <T weight="600">{title}</T>
        {subtitle && <T muted size={13}>{subtitle}</T>}
      </View>
      <Ionicons name="chevron-forward" color={c.muted} size={16} />
    </Pressable>
  );
}

function DocumentShortcut({ icon, title, subtitle, stacked, onPress }: { icon: IconName; title: string; subtitle: string; stacked: boolean; onPress: () => void }) {
  const { c } = useTheme();
  return (
    <Card style={stacked ? undefined : styles.shortcutCard}>
      <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityHint={subtitle} onPress={onPress} style={({ pressed }) => [styles.shortcut, { backgroundColor: pressed ? c.card2 : "transparent" }]}>
        <View style={styles.shortcutTop}>
          <View style={[styles.shortcutIcon, { backgroundColor: c.accentSoft }]}><Ionicons name={icon} color={c.accentStrong} size={22} /></View>
          <Ionicons name="arrow-forward-outline" color={c.muted} size={17} />
        </View>
        <View style={styles.linkText}>
          <T size={16} weight="700">{title}</T>
          <T muted size={13}>{subtitle}</T>
        </View>
      </Pressable>
    </Card>
  );
}

function RecoveryEmail() {
  const { api, cs, toast } = useCustomer();
  const [stage, setStage] = useState<"idle" | "confirm" | "enabled">("idle");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (verify: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await api("/api/v1/auth/recovery-email", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(verify ? { code } : {}),
      });
      const data = await r.json();
      if (!r.ok || typeof data.enabled !== "boolean") throw new Error(data.error || "Try again later.");
      setStage(data.enabled ? "enabled" : "confirm"); setCode("");
    } catch (e) { toast((e as Error).message, "error"); } finally { setBusy(false); }
  };
  return <View style={{ padding: 14, gap: 8 }}>
    <T weight="600">Password recovery</T>
    <T muted>{stage === "enabled" ? "Verified email · " + cs.me.email : stage === "confirm"
      ? "Enter the latest code from “Verify your recovery email” sent to " + cs.me.email + ". It expires in 15 minutes."
      : "You can request a reset code directly from Forgot password at sign-in. Verifying your email here is optional."}</T>
    {stage === "confirm" && <Input label="Email code" value={code} maxLength={6} keyboardType="number-pad"
      autoComplete="one-time-code" onChangeText={v => setCode(v.replace(/\D/g, "").slice(0, 6))} />}
    {stage !== "enabled" && <Button variant="outline" title={stage === "confirm" ? "Confirm code" : "Verify email"}
      disabled={busy || (stage === "confirm" && code.length !== 6)} onPress={() => submit(stage === "confirm")} />}
    {stage === "idle" && <Button variant="ghost" title="I already have a code" disabled={busy} onPress={() => setStage("confirm")} />}
    {stage === "confirm" && <Button variant="ghost" title="Request another code" disabled={busy} onPress={() => submit(false)} />}
  </View>;
}

export default function Account() {
  const { c } = useTheme();
  const { cs, logout, now } = useCustomer();
  const { width, fontScale } = useWindowDimensions();
  const b = cs.business;
  const me = cs.me;
  const upcoming = (cs.broadcasts ?? []).filter(({ dueAt }) => dueAt > now).length;
  const stackShortcuts = width < 340 || fontScale > 1.3;
  return (
    <ScrollPad>
      <Card style={{ borderColor: c.borderStrong }}>
        <View style={[styles.profile, { backgroundColor: c.accentSoft }]}>
          <Avatar name={me.name} size={68} />
          <View style={styles.profileText}>
            <T size={23} weight="700">{me.name}</T>
            <T muted size={14}>{me.email}</T>
            <Pill tone={me.verified ? "green" : "amber"} label={me.verified ? "Verified" : "Not verified"}
              icon={me.verified ? "shield-checkmark" : "shield-outline"} />
          </View>
        </View>
        <T muted size={13} style={styles.verification}>{me.verified
          ? "You can buy and sell on the P2P market."
          : "You can buy on P2P now. Our team verifies your account before you can sell."}</T>
      </Card>
      <View style={styles.documents}>
        <View accessibilityRole="header"><T size={16} weight="700">Documents</T></View>
        <View style={[styles.shortcuts, { flexDirection: stackShortcuts ? "column" : "row" }]}>
          <DocumentShortcut icon="folder-open-outline" title="Office" subtitle="Open and edit your files" stacked={stackShortcuts} onPress={() => router.push("/office")} />
          <DocumentShortcut icon="scan-outline" title="Scanner" subtitle="Scan and sign PDFs" stacked={stackShortcuts} onPress={() => router.push("/scanner")} />
        </View>
      </View>
      <Card title="Activity">
        <AccountLink icon="clipboard-outline" title="My requests" onPress={()=>router.push("/shop/requests")} />
        <AccountLink icon="chatbubbles-outline" title="Chat with support" onPress={()=>router.push("/shop/support")} />
        <AccountLink icon="checkbox-outline" title="My To-Do" subtitle="Tasks and notes" onPress={() => router.push("/todo")} />
        <AccountLink icon="alarm-outline" title="Reminders from us" subtitle={`${upcoming} upcoming`} onPress={() => router.push("/reminders")} />
        <AccountLink icon="swap-horizontal-outline" title="P2P market" onPress={() => router.push("/p2p")} />
      </Card>
      <Card title="Account & privacy">
        <RecoveryEmail />
        <AccountLink icon="phone-portrait-outline" title="Linked devices" subtitle="Manage signed-in phones and browsers" onPress={() => router.push("/devices")} />
        <AccountLink icon="ban-outline" title="Blocked contacts" onPress={() => router.push("/people/blocked")} />
      </Card>
      <StorageCard />
      <Card title="Contact us" icon="call-outline">
        <AccountLink icon="chatbubbles-outline" title="Chat with us" onPress={() => router.push("/shop/support")} />
        {!!b.phone && <Row title="Phone" subtitle={b.phone} />}
        {!!b.email && <Row title="Email" subtitle={b.email} />}
        {!!b.hours && <Row title="Hours" subtitle={b.hours} />}
      </Card>
      <Button variant="outline" icon="log-out-outline" title="Sign out" onPress={() => {
        confirm({ title: "Sign out?", message: "You can sign in again any time.", ok: "Sign out", danger: true, icon: "log-out-outline" }).then((ok) => { if (ok) logout(); });
      }} />
    </ScrollPad>
  );
}

const styles = StyleSheet.create({
  profile: { flexDirection: "row", alignItems: "center", padding: 16, gap: 14 },
  profileText: { flex: 1, minWidth: 0, gap: 4 },
  verification: { paddingHorizontal: 16, paddingVertical: 12, lineHeight: 19 },
  documents: { gap: 9 },
  shortcuts: { gap: 10 },
  shortcutCard: { flex: 1, minWidth: 0 },
  shortcut: { flex: 1, minHeight: 108, padding: 16, gap: 12, justifyContent: "space-between" },
  shortcutTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  shortcutIcon: { width: 40, height: 40, borderRadius: 13, alignItems: "center", justifyContent: "center" },
  link: { minHeight: 52, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  linkIcon: { width: 34, height: 34, borderRadius: 11, alignItems: "center", justifyContent: "center" },
  linkText: { minWidth: 0, gap: 2 },
  linkBody: { flex: 1 },
});
