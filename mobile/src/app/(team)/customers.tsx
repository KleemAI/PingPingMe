import { useState } from "react";
import { router } from "expo-router";
import { FlatList, Pressable, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTeam } from "@/lib/store";
import { screenSurface, useTheme } from "@/lib/theme";
import { dateTime } from "@/lib/format";
import type { User } from "@/lib/types";
import { Avatar, Button, Chips, Empty, Pill, SearchBar, Sheet, T } from "@/components/ui";
import { confirm } from "@/components/Confirm";
import { accessLabels, accessOptions, customerAccess, type CustomerAccess } from "@/shared/customerAccess";

type F = "unverified" | "verified" | "all" | "suspended";

/** Self-registered customers. Verification is manual: check the person, then tap Verify — they can then sell on P2P. */
export default function Customers() {
  const { c } = useTheme();
  const { db, act, team, me } = useTeam();
  const [f, setF] = useState<F>("unverified");
  const [q, setQ] = useState("");
  const [target, setTarget] = useState<User>();
  const [selection, setSelection] = useState<CustomerAccess>();
  const [saving, setSaving] = useState(false);
  const admin = me.role === "admin";
  const options = target ? accessOptions(customerAccess(target)) : [];
  const selected = options.find(o => o.id === selection);
  const changeAccess = async () => {
    if (!admin || !target || !selected || saving) return;
    setSaving(true);
    try {
      await act("customer.access", { id: target.id, expected: customerAccess(target), access: selected.id },
        selected.id === "active" ? "Access restored" : accessLabels[selected.id]);
      setTarget(undefined);
    } catch { /* act shows the error */ }
    finally { setSaving(false); }
  };
  const all = db.customers ?? [];
  const term = q.trim().toLowerCase();
  const list = all
    .filter((u) => f === "suspended" ? customerAccess(u) !== "active" : f === "all" || (f === "verified" ? u.verified : !u.verified))
    .filter((u) => !term || u.name.toLowerCase().includes(term) || u.email.toLowerCase().includes(term));

  const setVerified = (u: User, verified: boolean) => {
    const go = () => act("customer.verify", { id: u.id, verified }, verified ? `${u.name} can now sell on P2P` : "Verification removed");
    if (verified) return go();
    confirm({ title: "Remove verification?", message: `${u.name} won't be able to sell on P2P, and their products will be removed from the market.`, ok: "Remove", danger: true, icon: "shield-outline" })
      .then((ok) => { if (ok) go().catch(() => {}); });
  };

  return (
    <View style={{ flex: 1, ...screenSurface(c, c.screen) }}>
      <SearchBar clearable value={q} onChange={setQ} placeholder="Search name or email" />
      <Chips<F> value={f} onChange={setF} items={[
        { id: "unverified", label: "Not verified", count: all.filter((u) => !u.verified).length },
        { id: "verified", label: "Verified", count: all.filter((u) => u.verified).length },
        { id: "all", label: "All", count: all.length },
        ...(admin ? [{ id: "suspended" as const, label: "Suspended", count: all.filter(u => customerAccess(u) !== "active").length }] : []),
      ]} />
      <FlatList
        data={list}
        keyExtractor={(u) => u.id}
        contentContainerStyle={{ paddingBottom: 40 }}
        ListHeaderComponent={<T muted size={12.5} style={{ paddingHorizontal: 14, paddingBottom: 8 }}>Admins review seller applications in Market → Verification.</T>}
        ListEmptyComponent={<Empty icon="people-outline" title={f === "unverified" ? "Nobody waiting" : "No customers here"} text="Customers appear here when they sign up on the website or app." />}
        renderItem={({ item: u }) => (
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12, paddingHorizontal: 14, paddingVertical: 12, backgroundColor: c.card, borderBottomWidth: 1, borderColor: c.border }}>
            <Avatar name={u.name} size={42} />
            <View style={{ flex: 1, minWidth: 155, gap: 3 }}>
              <T weight="600" numberOfLines={1}>{u.name}</T>
              <T muted size={13} numberOfLines={1}>{u.email}</T>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
                <Pill tone={u.verified ? "green" : "amber"} label={u.verified ? "Verified" : "Not verified"} />
                {customerAccess(u) !== "active" && <Pill tone="red" label={accessLabels[customerAccess(u)]} />}
                {!!u.createdAt && <T muted size={11.5}>Joined {dateTime(u.createdAt)}</T>}
              </View>
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              <Button small variant="outline" disabled={!u.active} icon="chatbubble-outline" title="Chat" onPress={() => router.push({
                pathname: "/people/[id]", params: { id: "new", userId: u.id, name: u.name, role: "customer" }
              })} />
              {team.sellerReviewEnabled && (!u.verified || !admin)
                ? admin && <Button small variant="outline" title="Reviews" onPress={() => router.push("/p2p/verification")} />
                : u.verified
                ? <Button small variant="outline" title="Unverify" onPress={() => setVerified(u, false)} />
                : <Button small icon="shield-checkmark-outline" title="Verify" onPress={() => setVerified(u, true)} />}
              {admin && <Button small variant="outline" icon="ban-outline" title={customerAccess(u) === "active" ? "Suspend" : "Manage access"}
                onPress={() => { setSelection(undefined); setTarget(u); }} />}
            </View>
          </View>
        )}
      />
      {admin && target && <Sheet open title="Customer access" onClose={() => { if (!saving) setTarget(undefined); }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <Avatar name={target.name} size={42} />
          <View style={{ flex: 1 }}>
            <T weight="600" numberOfLines={1}>{target.name}</T>
            <T muted size={13} numberOfLines={1}>{target.email}</T>
          </View>
          <Pill tone={customerAccess(target) === "active" ? "green" : "red"} label={accessLabels[customerAccess(target)]} />
        </View>
        <View accessibilityRole="radiogroup" style={{ gap: 10 }}>
          {options.map(option => {
            const checked = option.id === selection;
            return <Pressable key={option.id} disabled={saving} accessibilityRole="radio" accessibilityState={{ checked }}
              onPress={() => setSelection(option.id)}
              style={{ flexDirection: "row", alignItems: "flex-start", gap: 10, padding: 14, borderRadius: 16,
                borderWidth: 1, borderColor: checked ? c.accentStrong : c.border, backgroundColor: checked ? c.accentSoft : c.card2 }}>
              <Ionicons name={checked ? "radio-button-on" : "radio-button-off"} size={21} color={checked ? c.accentStrong : c.muted} />
              <View style={{ flex: 1, gap: 4 }}>
                <T weight="600">{option.title}</T>
                <T muted size={13.5} style={{ lineHeight: 20 }}>{option.description}</T>
              </View>
            </Pressable>;
          })}
        </View>
        <T muted size={13}>Suspensions last until an admin restores access.</T>
        <Button title={selected?.action ?? "Confirm"} variant={selection && selection !== "active" ? "danger" : "primary"}
          disabled={!selected || saving} onPress={changeAccess} />
        <Button title="Cancel" variant="ghost" disabled={saving} onPress={() => setTarget(undefined)} />
      </Sheet>}
    </View>
  );
}
