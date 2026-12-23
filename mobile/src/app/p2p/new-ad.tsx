import { useMemo, useState } from "react";
import { Pressable, Switch, View } from "react-native";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as DocumentPicker from "expo-document-picker";
import { subtotal } from "@/shared/p2pMoney";
import { useTheme } from "@/lib/theme";
import { useStore } from "@/lib/store";
import { inr, METHODS, useP2P } from "@/lib/p2p";
import type { P2PAd, PaymentMethod } from "@/lib/p2p-types";
import { Button, Chips, Empty, Input, Select, T } from "@/components/ui";
import { ScrollPad } from "@/components/ScrollPad";
import { useProductPhotos } from "@/components/ProductPhotos";

const CATEGORIES = ["Courses", "AI tools", "Clothing", "3D Models", "Games", "Subscriptions", "Electronics"];
const num = (v: string) => Number(v.trim().replace(/,/g, ""));
type Plan = { label: string; price: string; soldOut: boolean };
/** Email + delivery options of a sell ad, as the form holds them. */
type Opts = { askEmail: boolean; auto: boolean; link: string; file: { id: string; name: string } | null };
const optsOf = (a?: P2PAd): Opts => ({ askEmail: !!a?.askEmail, auto: !!a?.delivery, link: a?.delivery?.link ?? "", file: a?.delivery?.file ?? null });
/** The options as the server takes them (p2p.ad.create / p2p.ad.options), or an error to show. */
function optsPayload(o: Opts): { error: string } | Record<string, unknown> {
  if (!o.auto) return { askEmail: o.askEmail, delivery: "manual" };
  const link = o.link.trim();
  if (link && (link.length > 2000 || !/^https?:\/\/\S+$/i.test(link))) return { error: "The delivery link must start with http:// or https://" };
  if (!link && !o.file) return { error: "Add a link or a file for automatic delivery" };
  return { askEmail: o.askEmail, delivery: "auto", deliveryLink: link || undefined, deliveryFile: o.file?.id };
}

/** "Ask the buyer for an email" and "Delivery: I'll deliver myself / Automatic (digital)" — sell ads only. */
function DeliveryOptions({ v, onChange }: { v: Opts; onChange: (v: Opts) => void }) {
  const { c } = useTheme();
  const { upload } = useStore();
  const [busy, setBusy] = useState(false);
  const pickFile = async () => {
    const r = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: false }).catch(() => null);
    const f = r && !r.canceled ? r.assets?.[0] : undefined;
    if (!f) return;
    setBusy(true);
    try {
      const up = await upload({ uri: f.uri, name: f.name, mimeType: f.mimeType, size: f.size, file: (f as unknown as { file?: Blob }).file }, { raw: true });
      onChange({ ...v, file: { id: up.id, name: up.name } });
    } catch { /* toast shown */ } finally { setBusy(false); }
  };
  const choice = (auto: boolean, label: string) => {
    const on = v.auto === auto;
    return (
      <Pressable onPress={() => onChange({ ...v, auto })} accessibilityRole="radio" accessibilityState={{ checked: on }}
        style={{ flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 999, borderWidth: 1, borderColor: on ? c.accent : c.borderStrong, backgroundColor: on ? c.accentSoft : c.card, paddingHorizontal: 12, paddingVertical: 7 }}>
        <Ionicons name={on ? "radio-button-on" : "radio-button-off"} size={16} color={on ? c.accentStrong : c.muted} /><T size={13.5}>{label}</T>
      </Pressable>
    );
  };
  return (
    <>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <T size={15} weight="600" style={{ flex: 1 }}>Ask the buyer for an email (e.g. for activation)</T>
        <Switch value={v.askEmail} onValueChange={(askEmail) => onChange({ ...v, askEmail })} accessibilityLabel="Ask the buyer for an email" />
      </View>
      <View style={{ gap: 8 }}>
        <T size={12.5} muted weight="500">Delivery</T>
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          {choice(false, "I'll deliver myself")}
          {choice(true, "Automatic (digital)")}
        </View>
        {v.auto && (
          <>
            <Input label="Link" value={v.link} onChangeText={(link) => onChange({ ...v, link })} placeholder="https://…" maxLength={2000}
              keyboardType="url" autoCapitalize="none" autoCorrect={false} />
            {v.file ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: c.card2, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 }}>
                <Ionicons name="document-attach-outline" size={18} color={c.muted} />
                <T size={13.5} style={{ flex: 1 }} numberOfLines={1}>{v.file.name}</T>
                <Pressable onPress={() => onChange({ ...v, file: null })} hitSlop={6} accessibilityLabel="Remove file"><Ionicons name="close-circle-outline" size={22} color={c.muted} /></Pressable>
              </View>
            ) : (
              <Button variant="outline" icon="attach-outline" title={busy ? "Uploading…" : "Add a file"} onPress={pickFile} disabled={busy} />
            )}
            <T size={12.5} muted>Add a link, a file or both. The buyer gets them once you confirm their payment; nobody sees them before that.</T>
          </>
        )}
      </View>
    </>
  );
}

/** Change the email / delivery options of one of your sell ads (opened as /p2p/new-ad?edit=<adId>). */
function EditOptions({ ad }: { ad: P2PAd }) {
  const { c } = useTheme();
  const { run } = useP2P();
  const photos = useProductPhotos(ad);
  const [o, setO] = useState(() => optsOf(ad));
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const p = optsPayload(o);
    if ("error" in p) return setErr(String(p.error));
    setBusy(true);
    try {
      const images = await photos.save();
      if (!images) return;
      await run("p2p.ad.options", { id: ad.id, images, ...p }, "Saved — new orders use these options");
      router.back();
    } catch { /* toast shown */ } finally { setBusy(false); }
  };
  return (
    <ScrollPad keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: "Edit listing" }} />
      <T weight="600" size={16}>{ad.product}</T>
      {photos.picker(busy)}
      <DeliveryOptions v={o} onChange={(x) => { setO(x); setErr(""); }} />
      <T size={12.5} muted>Open orders keep the delivery they were placed with.</T>
      {!!err && <T size={13.5} color={c.danger}>{err}</T>}
      <Button title={busy ? "Saving…" : "Save"} onPress={save} disabled={busy} />
    </ScrollPad>
  );
}

/** Sell a product on the market: picture, name, category, price (or plans), how many, payment, terms. */
export default function NewAdScreen() {
  const { edit } = useLocalSearchParams<{ edit?: string }>();
  const { ad } = useP2P();
  if (!edit) return <NewAd />;
  const a = ad(edit);
  if (!a || a.side !== "sell") return <Empty icon="alert-circle-outline" title="This product can't be edited" />;
  return <EditOptions ad={a} />;
}

function NewAd() {
  const { c } = useTheme();
  const photos = useProductPhotos();
  const { s, me, canSell, run } = useP2P();
  const [f, setF] = useState({ product: "", category: "", unit: "", price: "", qty: "", window: "30", terms: "" });
  const [plans, setPlans] = useState<Plan[]>([]);
  const [busy, setBusy] = useState(false);
  const [payments, setPayments] = useState<PaymentMethod[]>([me.payTo?.bank && !me.payTo.upi ? "Bank transfer" : "UPI"]);
  const [opts, setOpts] = useState<Opts>(() => optsOf());
  const [err, setErr] = useState("");
  const set = (k: keyof typeof f) => (v: string) => { setF((x) => ({ ...x, [k]: v })); setErr(""); };
  const cats = useMemo(() => Array.from(new Set([...CATEGORIES, ...s.ads.map((a) => a.category).filter((x): x is string => !!x)])), [s.ads]);
  const noPayTo = !me.payTo?.upi && !me.payTo?.bank;
  const qty = num(f.qty);
  const usePlans = plans.length > 0;
  const prices = usePlans ? plans.filter((p) => num(p.price) > 0).map((p) => num(p.price)) : [num(f.price)].filter((x) => x > 0);

  const submit = async () => {
    if (!f.product.trim()) return setErr("Enter the product name");
    if (usePlans ? plans.some((p) => !p.label.trim() || !(num(p.price) > 0)) : !(num(f.price) > 0)) return setErr(usePlans ? "Each plan needs a name and a price" : "Enter the price");
    if (usePlans && plans.every((p) => p.soldOut)) return setErr("At least one plan must be available");
    if (!Number.isInteger(qty) || qty < 1) return setErr("Enter how many you have, as a whole number");
    if (prices.some(x => subtotal(x, 1) !== x)) return setErr("Use at most two decimal places for prices");
    if (!payments.length) return setErr("Pick at least one payment method");
    if (canSell && payments.some(m => m === "UPI" ? !me.payTo?.upi : !me.payTo?.bank))
      return setErr("Add the selected payment details in Profile or choose another payment method.");
    const o = optsPayload(opts);
    if ("error" in o) return setErr(String(o.error));
    const low = Math.min(...prices), high = Math.max(...prices);
    setBusy(true);
    try {
      const images = await photos.save();
      if (!images) return;
      await run("p2p.ad.create", {
        side: "sell", product: f.product.trim(), category: f.category.trim() || undefined, unit: f.unit.trim() || undefined, images,
        price: low, totalQty: qty, minAmount: low, maxAmount: subtotal(high, qty), payments, payWindowMin: Number(f.window), terms: f.terms.trim() || undefined,
        plans: usePlans ? plans.map((p) => ({ label: p.label.trim(), price: num(p.price), soldOut: p.soldOut || undefined })) : undefined,
        ...o,
      }, canSell ? "Your product is live on the market" : "Saved to My Products. Pending verification.");
      if (canSell) router.back();
      else router.dismissTo("/p2p/ads");
    } finally { setBusy(false); }
  };

  return (
    <ScrollPad keyboardShouldPersistTaps="handled">
      {!canSell && (
        <View style={{ backgroundColor: c.note, borderColor: c.noteBorder, borderWidth: 1, borderRadius: 12, padding: 12, gap: 6 }}>
          <T size={14} weight="600" color={c.noteText}>Pending verification</T>
          <T size={13} color={c.noteText}>Save your product now. Only you can see it until your seller account is verified and payment details are added.</T>
        </View>
      )}
      {canSell && noPayTo && (
        <Pressable onPress={() => router.push("/p2p/profile")} style={{ backgroundColor: c.note, borderRadius: 12, padding: 12 }}>
          <T size={13} color={c.noteText}>Add where buyers pay you (UPI or bank) on your Profile before selling. Tap to open Profile.</T>
        </Pressable>
      )}

      {photos.picker(busy)}
      <Input label="Product name" value={f.product} onChangeText={set("product")} placeholder="e.g. Draftly AI · Creator" maxLength={80} />
      <View style={{ gap: 4 }}>
        <T size={12.5} muted weight="500">Category</T>
        <View style={{ marginHorizontal: -14 }}>
          <Chips items={cats.map((x) => ({ id: x, label: x }))} value={f.category} onChange={set("category")} />
        </View>
        <Input value={f.category} onChangeText={set("category")} placeholder="…or type your own" maxLength={40} />
      </View>

      <View style={{ gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <T size={15} weight="600">Plans with their own price</T>
          <Switch value={usePlans} onValueChange={(v) => setPlans(v ? [{ label: "1 month", price: f.price, soldOut: false }, { label: "3 months", price: "", soldOut: false }] : [])} />
        </View>
        {usePlans ? (
          <>
            {plans.map((p, i) => (
              <View key={i} style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                <View style={{ flex: 1.3 }}><Input value={p.label} onChangeText={(v) => setPlans((x) => x.map((y, j) => (j === i ? { ...y, label: v } : y)))} placeholder="e.g. 12 months" maxLength={30} /></View>
                <View style={{ flex: 1 }}><Input value={p.price} onChangeText={(v) => setPlans((x) => x.map((y, j) => (j === i ? { ...y, price: v } : y)))} placeholder="₹ price" keyboardType="decimal-pad" /></View>
                <Pressable onPress={() => setPlans((x) => x.map((y, j) => (j === i ? { ...y, soldOut: !y.soldOut } : y)))} hitSlop={6} accessibilityLabel="Sold out">
                  <T size={12} weight="600" color={p.soldOut ? c.danger : c.muted}>{p.soldOut ? "Sold out" : "In stock"}</T>
                </Pressable>
                <Pressable onPress={() => setPlans((x) => x.filter((_, j) => j !== i))} hitSlop={6} accessibilityLabel="Remove plan"><Ionicons name="close-circle-outline" size={22} color={c.muted} /></Pressable>
              </View>
            ))}
            {plans.length < 8 && <Pressable onPress={() => setPlans((x) => [...x, { label: "", price: "", soldOut: false }])}><T color={c.accentStrong} weight="600">+ Add plan</T></Pressable>}
          </>
        ) : (
          <View style={{ flexDirection: "row", gap: 10 }}>
            <View style={{ flex: 1 }}><Input label="Price (₹)" value={f.price} onChangeText={set("price")} keyboardType="decimal-pad" placeholder="1299" /></View>
            <View style={{ flex: 1 }}><Input label="Price note (optional)" value={f.unit} onChangeText={set("unit")} placeholder="/ month, Full course, S-XL" maxLength={30} /></View>
          </View>
        )}
        {usePlans && <Input label="Price note (optional)" value={f.unit} onChangeText={set("unit")} placeholder="/ month" maxLength={30} />}
      </View>

      <Input label="How many do you have?" value={f.qty} onChangeText={set("qty")} keyboardType="number-pad" placeholder="25" hint="Buyers can order up to this many; it goes down as people order." />

      <View style={{ gap: 5 }}>
        <T size={12.5} muted weight="500">Payment methods you accept</T>
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          {METHODS.map((m) => {
            const on = payments.includes(m);
            return (
              <Pressable key={m} onPress={() => setPayments((p) => (on ? p.filter((x) => x !== m) : [...p, m]))} accessibilityRole="checkbox" accessibilityState={{ checked: on }}
                style={{ flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 999, borderWidth: 1, borderColor: on ? c.accent : c.borderStrong, backgroundColor: on ? c.accentSoft : c.card, paddingHorizontal: 12, paddingVertical: 7 }}>
                <Ionicons name={on ? "checkbox" : "square-outline"} size={16} color={on ? c.accentStrong : c.muted} /><T size={13.5}>{m}</T>
              </Pressable>
            );
          })}
        </View>
      </View>
      <Select label="Buyer must pay within" value={f.window} onChange={set("window")} options={["15", "30", "45", "60"].map((w) => ({ value: w, label: `${w} minutes` }))} />
      <DeliveryOptions v={opts} onChange={(x) => { setOpts(x); setErr(""); }} />
      <Input label="Your terms (optional)" multiline value={f.terms} onChangeText={set("terms")} maxLength={500} placeholder="e.g. Code sent in the chat within 5 minutes after payment." />
      {prices.length > 0 && qty > 0 && <T size={12.5} muted>From {inr(Math.min(...prices))}{f.unit ? ` ${f.unit}` : ""} · {qty} available</T>}
      {!!err && <T size={13.5} color={c.danger}>{err}</T>}
      <Button title={canSell ? "Publish product" : "Save product"} onPress={submit} disabled={(canSell && noPayTo) || busy} />
    </ScrollPad>
  );
}
