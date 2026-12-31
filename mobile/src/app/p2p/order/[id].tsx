import { openExternalLink } from "@/lib/openExternalLink";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, ScrollView, Share, StyleSheet, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as DocumentPicker from "expo-document-picker";
import { saveOrderFile } from "@/lib/orderDownload";
import { usePdf } from "@/components/PdfOpen";
import { isPdf } from "@/shared/pdf";
import { useStore } from "@/lib/store";
import { screenSurface, useTheme } from "@/lib/theme";
import { time } from "@/lib/format";
import { inr, paymentCountdown, STATUS, useP2P } from "@/lib/p2p";
import { extensionHours, extensionLabel, extensionPrompt, paymentDeadline, type ExtensionHours } from "@/shared/p2pPaymentTime";
import { discardItem, retryItem, sendNow, stillPending, useOutbox } from "@/lib/outbox";
import { Button, Card, Empty, Input, KV, Pill, Sheet, T } from "@/components/ui";
import { shopChatMode } from "@/shared/sellerShop";
import { MerchantLine } from "@/components/P2P";
import { CancelOrder } from "@/components/p2p/CancelOrder";
import { MediaAttachment } from "@/components/Media";
import { Composer } from "@/components/Thread";
import Sponsored from "@/components/Sponsored";
import { RichText, isBare } from "@/components/RichText";
import { confirm } from "@/components/Confirm";

const ask = (title: string, msg: string, ok: string, fn: () => unknown, destructive = false) => {
  confirm({ title, message: msg, ok, cancel: "Back", danger: destructive }).then((yes) => { if (yes) Promise.resolve(fn()).catch(() => {}); });
};

/** One P2P order: timer, payment details, proof, release, cancel, appeal, rating and the chat with the other person. */
export default function OrderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { c } = useTheme();
  const session = useStore();
  const { upload, openFile, toast } = session;
  const showPdf = usePdf();
  const { s, me, order, merchant, myRole, now, run, say } = useP2P();
  const [proof, setProof] = useState<{ uri: string; name: string; mimeType?: string; file?: Blob } | null>(null);
  const [appealOpen, setAppealOpen] = useState(false);
  const [extending, setExtending] = useState(false);
  const [reason, setReason] = useState("");
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const o = order(id);
  const role = o ? myRole(o) : null;
  // instant send: my messages still on their way to the server (a "p2p:<orderId>" thread in the outbox)
  const outKey = `p2p:${id}`;
  const outbox = useOutbox(id ? outKey : null);
  const pending = o && role ? stillPending(outbox, o.messages, (m) => ({ id: m.id, mine: m.from === role, text: m.text, files: (m.attachments ?? []).map((a) => a.id) })) : [];
  // a bubble that just appeared scrolls into view too, not only the server's messages
  const count = (o?.messages.length ?? 0) + pending.length;
  useEffect(() => { setTimeout(() => scroll.current?.scrollToEnd({ animated: false }), 50); }, [count]);

  if (!o) return <Empty icon="alert-circle-outline" title="Order not found" />;
  if (!role) return <Empty icon="lock-closed-outline" title="You are not part of this order" />;
  const other = merchant(role === "buyer" ? o.sellerId : o.buyerId);
  const seller = merchant(o.sellerId);
  const left = o.expiresAt - now;
  const cancelOrder = (o.status === "paid" || (o.status === "pending_payment" && left > 0)) && (
    <CancelOrder key={o.id + o.status} order={o} market={s}
      onConfirm={() => run("p2p.cancel", { id: o.id, confirmed: true, expectedStatus: o.status }, "Order cancelled")} />
  );
  const payTo = o.paymentMethod === "UPI" ? seller?.payTo?.upi : seller?.payTo?.bank;
  const extendPayment = async (hours: ExtensionHours) => {
    if (!await confirm(extensionPrompt(o.expiresAt, hours))) return;
    setExtending(true);
    try {
      await run("p2p.extendPayment", { id: o.id, hours }, "Payment time extended");
    } finally {
      setExtending(false);
    }
  };

  const headline = {
    pending_payment: role === "buyer" ? `Pay ${inr(o.amount)} to the seller` : `Waiting for ${other?.name ?? "the buyer"} to pay`,
    paid: role === "buyer" ? "Payment sent — waiting for the seller" : `${other?.name ?? "The buyer"} says they paid ${inr(o.amount)}`,
    appeal: "Appeal in progress — our team is reviewing",
    completed: "Trade completed",
    cancelled: "Order cancelled",
  }[o.status];

  const pickProof = async () => {
    const r = await DocumentPicker.getDocumentAsync({ type: ["image/*", "application/pdf"], copyToCacheDirectory: true, multiple: false });
    if (r.canceled || !r.assets?.[0]) return;
    const f = r.assets[0];
    setProof({ uri: f.uri, name: f.name, mimeType: f.mimeType, file: (f as unknown as { file?: Blob }).file });
  };
  // no clipboard module in the app: the web copies, phones open the share sheet (it has "Copy")
  const copy = async (text: string) => {
    try {
      if (Platform.OS === "web") { await globalThis.navigator?.clipboard?.writeText(text); toast("Copied"); }
      else await Share.share({ message: text });
    } catch { /* closed */ }
  };
  const openLink = (url: string) => { openExternalLink(url).catch(() => toast("Couldn't open the link", "error")); };
  const markPaid = async () => {
    const att = proof ? await upload(proof) : undefined;
    await run("p2p.paid", { id: o.id, proof: att?.id }, "Seller notified");
    setProof(null);
  };

  return (
    <View style={{ flex: 1, ...screenSurface(c, c.screen) }}>
      <ScrollView ref={scroll} contentContainerStyle={{ padding: 14, gap: 12, paddingBottom: 20 }} keyboardShouldPersistTaps="handled">
        <Card>
          <View style={{ padding: 16, gap: 12 }}>
            <View style={{ flexDirection: "row", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <T weight="700">{o.ref}</T>
              <Pill tone={STATUS[o.status].tone} label={STATUS[o.status].label} />
              <T muted size={12.5}>You are the {role}</T>
            </View>
            <T weight="700" size={19}>{headline}</T>
            {o.status === "pending_payment" && (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, alignSelf: "flex-start", backgroundColor: left < 5 * 60_000 ? "rgba(217,58,74,0.12)" : c.note, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 6 }}>
                <Ionicons name="timer-outline" size={18} color={left < 5 * 60_000 ? c.danger : c.noteText} />
                <T weight="700" size={20} color={left < 5 * 60_000 ? c.danger : c.noteText}>{paymentCountdown(left)}</T>
                <T size={12} color={left < 5 * 60_000 ? c.danger : c.noteText}>left to pay</T>
              </View>
            )}
            {o.status === "pending_payment" && !!o.paymentExtensionHours && (
              <T muted size={13}>Extended by {extensionLabel(o.paymentExtensionHours)} · Due {paymentDeadline(o.expiresAt)}</T>
            )}
            {o.status === "cancelled" && <T muted size={13.5}>{o.cancelReason}. The stock went back to the seller.</T>}
            {o.status === "cancelled" && !!o.paidAt && <T size={13.5}>No automatic refund.</T>}
            {o.status === "appeal" && <T muted size={13.5}>Reason: {o.appealReason}</T>}
            {!!o.appealResolution && o.status !== "appeal" && <T size={13.5}><T weight="700" size={13.5}>Appeal outcome: </T>{o.appealResolution}</T>}
          </View>
        </Card>

        <Card>
          <View style={{ padding: 16, gap: 12 }}>
            <KV k="Product" v={o.product} />
            <KV k="Quantity" v={`${o.qty} ${o.qty === 1 ? "unit" : "units"} × ${inr(o.price)}`} />
            <KV k={role === "buyer" ? "You pay" : "You receive"} v={<T weight="700" size={17} color={c.accentStrong}>{inr(o.amount)}</T>} />
            <KV k="Payment" v={o.paymentMethod} />
            {!!o.buyerEmail && (role === "seller"
              ? <KV k="Activate on" v={
                  <Pressable onPress={() => copy(o.buyerEmail!)} accessibilityLabel={`Copy ${o.buyerEmail}`} hitSlop={6} style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 }}>
                    <T weight="700" size={14} style={{ userSelect: "text", flexShrink: 1 }} numberOfLines={1}>{o.buyerEmail}</T>
                    <Ionicons name="copy-outline" size={16} color={c.accentStrong} />
                  </Pressable>
                } />
              : <KV k="Your email" v={<T size={14} style={{ userSelect: "text" }}>{o.buyerEmail}</T>} />)}
            {other && <View style={{ borderTopWidth: 1, borderColor: c.border, paddingTop: 10, marginTop: 2 }}><MerchantLine m={other} size={34} /></View>}
          </View>
        </Card>

        {o.delivery && (role === "seller" || o.status === "completed") && (
          <Card title={role === "buyer" ? "Your product" : "Automatic delivery"} icon={role === "buyer" ? "gift-outline" : "flash-outline"}>
            <View style={{ padding: 16, gap: 12 }}>
              {!!o.delivery.link && (
                <View style={{ backgroundColor: c.card2, borderRadius: 12, padding: 12, gap: 8 }}>
                  <T muted size={12}>Link</T>
                  <T size={14} style={{ userSelect: "text" }} numberOfLines={3}>{o.delivery.link}</T>
                  <View style={{ flexDirection: "row", gap: 8 }}>
                    <Button style={{ flex: 1 }} small icon="open-outline" title="Open" onPress={() => openLink(o.delivery!.link!)} />
                    <Button style={{ flex: 1 }} small variant="outline" icon="copy-outline" title="Copy" onPress={() => copy(o.delivery!.link!)} />
                  </View>
                </View>
              )}
              {!!o.delivery.file && (
                <>
                  {isPdf(o.delivery.file) && <Button icon="open-outline" title={`Open ${o.delivery.file.name}`} onPress={() => showPdf({ file: o.delivery!.file! })} />}
                  <Button variant={o.delivery.link || isPdf(o.delivery.file) ? "outline" : "primary"} icon="download-outline" title={`Download ${o.delivery.file.name}`} onPress={() => saveOrderFile(session, o.delivery!.file!)} />
                </>
              )}
              {role === "seller" && <T muted size={12.5}>{o.status === "completed" ? "The buyer has it now." : "The buyer gets this as soon as you release the order."}</T>}
            </View>
          </Card>
        )}

        {role === "buyer" && o.autoDelivery && !o.delivery && o.status !== "cancelled" && (
          <Card>
            <View style={{ padding: 14, flexDirection: "row", alignItems: "center", gap: 10 }}>
              <Ionicons name="flash-outline" size={20} color={c.accentStrong} />
              <T size={13.5} style={{ flex: 1 }}>Delivered automatically once the seller confirms your payment.</T>
            </View>
          </Card>
        )}

        {role === "buyer" && o.status === "pending_payment" && (
          <Card title="Pay the seller" icon="wallet-outline">
            <View style={{ padding: 16, gap: 12 }}>
              <T size={13.5}>Send exactly <T weight="700" size={13.5}>{inr(o.amount)}</T> via {o.paymentMethod}. Check the recipient name in your payment app before sending.</T>
              <View style={{ backgroundColor: c.card2, borderRadius: 12, padding: 12, gap: 4 }}>
                <T muted size={12}>{o.paymentMethod === "UPI" ? "UPI ID" : "Account number and IFSC"}</T>
                <T weight="700" size={17} style={{ userSelect: "text" }}>{payTo ?? "Payment details unavailable. Do not transfer money."}</T>
                <T muted size={12}>Account name: {seller?.payTo?.accountName ?? "—"}</T>
                {!!payTo && <T muted size={11.5}>Press and hold to copy.</T>}
              </View>
              <Button variant="outline" icon="attach-outline" title={proof ? `Proof: ${proof.name}` : "Attach payment screenshot (optional)"} onPress={pickProof} />
              <Button title="I have paid — notify seller" onPress={() => ask("Have you paid?", `Only continue if ${inr(o.amount)} has left your account.`, "Yes, I paid", markPaid)} />
              {cancelOrder}
              <T size={12} color={c.noteText}>False payment claims can get your account suspended.</T>
            </View>
          </Card>
        )}

        {role === "buyer" && o.status === "paid" && (
          <Card>
            <View style={{ padding: 16, gap: 12 }}>
              <T size={13.5} muted>{seller?.name ?? "The seller"} has been notified{o.proof ? " and can see your proof" : ""}.{seller?.avgReleaseMin ? ` They usually release in about ${seller.avgReleaseMin} minutes.` : ""}</T>
              {cancelOrder}
              <Button variant="outline" icon="scale-outline" title="Open an appeal" onPress={() => setAppealOpen(true)} />
            </View>
          </Card>
        )}

        {role === "seller" && o.status === "pending_payment" && (
          <Card>
            <View style={{ padding: 16, gap: 12 }}>
              <T muted size={13.5}>{o.qty} {o.qty === 1 ? "unit is" : "units are"} held for this order. Don&apos;t release anything until the buyer marks it paid and you see the money in your account. If time runs out, the order is cancelled and the reserved stock becomes available again.</T>
              {left > 0 && o.paymentExtensionHours === 0 && (
                <View style={{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border, paddingTop: 12, gap: 6 }}>
                  <T weight="600">Extend payment time</T>
                  <T muted size={13}>You can extend this order once.</T>
                  <View style={{ flexDirection: "row", gap: 10, marginTop: 6 }}>
                    {extensionHours.map((hours) => (
                      <Button key={hours} style={{ flex: 1 }} variant="outline" title={`+${extensionLabel(hours)}`} disabled={extending} onPress={() => extendPayment(hours)} />
                    ))}
                  </View>
                </View>
              )}
              {cancelOrder}
            </View>
          </Card>
        )}

        {role === "seller" && (o.status === "paid" || o.status === "appeal") && (
          <Card title="Check before you release" icon="shield-checkmark-outline">
            <View style={{ padding: 16, gap: 12 }}>
              {o.proof
                ? <Button variant="outline" icon={isPdf(o.proof) ? "document-text-outline" : "image-outline"} title={`View proof: ${o.proof.name}`} onPress={() => isPdf(o.proof!) ? showPdf({ file: o.proof! }) : Platform.OS === "web" ? saveOrderFile(session, o.proof!) : openFile(o.proof!)} />
                : <T muted size={13}>No proof attached.</T>}
              <T size={13.5}>• Open your bank or UPI app. A screenshot alone cannot confirm payment.{"\n"}• Check that {payTo ?? "your account"} received <T weight="700" size={13.5}>{inr(o.amount)}</T>.{"\n"}• Check that the sender matches {other?.name}.</T>
              <Button title={`Release ${o.qty} ${o.qty === 1 ? "unit" : "units"}`} onPress={() => ask("Release the goods?", `Only if ${inr(o.amount)} is in your account. This can't be undone.`, "Release", () => run("p2p.release", { id: o.id }, "Released — order completed"))} />
              {cancelOrder}
              {o.status === "paid" && <Button variant="outline" title="Payment not received — appeal" onPress={() => setAppealOpen(true)} />}
            </View>
          </Card>
        )}

        {o.status === "completed" && (
          <Card>
            <View style={{ padding: 16, gap: 12 }}>
              <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                <Ionicons name="checkmark-circle" size={20} color={c.accentStrong} />
                <T weight="600">Released{o.releasedAt ? ` at ${time(o.releasedAt)}` : ""}</T>
              </View>
              {role === "buyer" && !o.rating && (
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <Button style={{ flex: 1 }} variant="outline" icon="thumbs-up-outline" title="Good" onPress={() => run("p2p.rate", { id: o.id, positive: true }, "Thanks for rating")} />
                  <Button style={{ flex: 1 }} variant="outline" icon="thumbs-down-outline" title="Bad" onPress={() => run("p2p.rate", { id: o.id, positive: false }, "Thanks for rating")} />
                </View>
              )}
              {!!o.rating && <T muted size={13}>Rating given: {o.rating === "positive" ? "👍 Good" : "👎 Bad"}</T>}
            </View>
          </Card>
        )}

        <Card title={`Chat with ${other?.name ?? "the other person"}`} icon="chatbubbles-outline">
          <Sponsored slot="all-chats" />
          <View style={{ padding: 12, gap: 6, backgroundColor: c.bg }}>
            {o.messages.map((m) => m.from === "system"
              ? <T key={m.id} muted size={12} style={{ alignSelf: "center", textAlign: "center", backgroundColor: c.card, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3 }}>{m.text}</T>
              : (
                <View key={m.id} style={{ alignSelf: m.from === role ? "flex-end" : "flex-start", maxWidth: "82%", backgroundColor: !m.attachments?.length && isBare(m.text) ? "transparent" : m.from === role ? c.bubbleOut : c.bubbleIn, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6 }}>
                  {!!m.text && <RichText text={m.text} size={14.5} />}
                  {m.attachments?.map((x) => <MediaAttachment key={x.id} a={x} />)}
                  <T muted size={10.5} style={{ alignSelf: "flex-end" }}>{time(m.at)}</T>
                </View>
              ))}
            {pending.map((it) => (
              <View key={it.tmpId} style={{ alignSelf: "flex-end", maxWidth: "82%", backgroundColor: !it.attachments.length && isBare(it.text) ? "transparent" : c.bubbleOut, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 6 }}>
                {!!it.text && <RichText text={it.text} size={14.5} />}
                {it.attachments.map((x) => <MediaAttachment key={x.id} a={x} />)}
                <View style={{ flexDirection: "row", alignItems: "center", gap: 3, alignSelf: "flex-end" }}>
                  <T muted size={10.5}>{time(it.createdAt)}</T>
                  {it.state !== "failed" && <Ionicons name={it.state === "sent" ? "checkmark" : "time-outline"} size={12} color={c.muted} />}
                </View>
                {/* same as NotSent in components/Thread.tsx */}
                {it.state === "failed" && (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 10, borderTopWidth: StyleSheet.hairlineWidth, borderColor: c.danger, marginTop: 4, paddingTop: 4 }}>
                    <T size={12} color={c.danger} style={{ flex: 1 }}>Not sent{it.error ? ` · ${it.error}` : ""}</T>
                    <Pressable onPress={() => retryItem(outKey, it.tmpId)} hitSlop={8}><T weight="700" size={12.5} color={c.danger}>↻ Retry</T></Pressable>
                    <Pressable onPress={() => discardItem(outKey, it.tmpId)} hitSlop={8} accessibilityLabel="Delete this message"><Ionicons name="close" size={15} color={c.danger} /></Pressable>
                  </View>
                )}
              </View>
            ))}
          </View>
        </Card>
      </ScrollView>

      {role === "buyer" && seller && s.ads.some(a => a.merchantId === o.sellerId && a.side === "sell" && a.online) &&
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-evenly", paddingVertical: 4 }}>
          {["Catalog", "Cart"].map(tab => <Pressable key={tab} accessibilityRole="link" style={{ padding: 11 }}
            onPress={() => router.push({ pathname: "/p2p/merchant/[id]", params: { id: seller.id, tab: tab.toLowerCase() } })}>
            <T weight="600" size={14} color={c.accentStrong}>{tab}</T>
          </Pressable>)}
          {seller.shopBot !== false && shopChatMode(me, seller) && <Pressable accessibilityRole="link" style={{ padding: 11 }}
            onPress={() => shopChatMode(me, seller) === "shopping"
              ? router.push({ pathname: "/p2p/shop-chat/[id]", params: { id: seller.id } })
              : router.push({ pathname: "/people/[id]", params: { id: "new", userId: seller.id, name: seller.name, role: seller.kind, catalog: "1" } })}>
            <T weight="600" size={14} color={c.accentStrong}>Shop menu →</T>
          </Pressable>}
        </View>}
      {o.status !== "cancelled" && (
        <Composer draftId={outKey} modes={[{ id: "p2p", kind: "customer", label: "Message", hint: "Text, photos, videos, documents or a voice note" }]}
          onSend={(_m, text, att) => {
            // instant send: the bubble shows at once and the box clears; the real send runs in the background
            // (one after another per order) and the bubble says how it went — so nothing is awaited or thrown here
            const orderId = o.id;
            sendNow(outKey, { text, attachments: att }, o.messages.map((m) => m.id), () => say(orderId, text, att.map((x) => x.id)));
            return Promise.resolve();
          }} />
      )}

      <Sheet open={appealOpen} onClose={() => setAppealOpen(false)} title="Open an appeal">
        <T muted size={13.5}>Our support team will look at the chat and both sides&apos; proof, then decide. The goods stay held until then.</T>
        <Input label="What went wrong?" multiline value={reason} onChangeText={setReason} maxLength={1000}
          placeholder={role === "buyer" ? "e.g. I paid 25 minutes ago but the seller is not responding" : "e.g. The money has not arrived in my account"} />
        <Button variant="danger" title="Submit appeal" disabled={reason.trim().length < 5} onPress={async () => { await run("p2p.appeal", { id: o.id, reason: reason.trim() }, "Appeal opened"); setAppealOpen(false); setReason(""); }} />
      </Sheet>
    </View>
  );
}
