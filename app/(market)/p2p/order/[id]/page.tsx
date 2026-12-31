"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Check, ChevronLeft, Clock3, Copy, RotateCw, X, Download, ExternalLink, Gift, Mail, Paperclip, Zap, ThumbsDown, ThumbsUp, AlertTriangle, CheckCircle2, XCircle, Scale, Timer } from "lucide-react";
import { inr, paymentCountdown, STATUS, useP2P, type Result } from "@/lib/p2p/store";
import { CancelOrder } from "../../_components/CancelOrder";
import { extensionHours, extensionLabel, extensionPrompt, paymentDeadline, type ExtensionHours } from "@/mobile/src/shared/p2pPaymentTime";
import type { P2POrder } from "@/lib/p2p/types";
import { AttachmentChip, Button, Card, PdfButton, Pill, inputCls } from "@/components/ui";
import { isPdf } from "@/mobile/src/shared/pdf";
import { Composer } from "@/components/Thread";
import Sponsored from "@/components/Sponsored";
import { shopChatMode } from "@/mobile/src/shared/sellerShop";
import { MerchantLine } from "../../_components/bits";
import { RichText, isBare } from "@/components/RichText";
import { ask } from "@/components/Confirm";
import { discardItem, retryItem, sendNow, stillPending, useOutbox } from "@/lib/client/outbox";

const time = (t: number) => new Date(t).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
const kb = (n: number) => (n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** The automatic delivery: the buyer sees it once the order is completed, the seller always. */
function DeliveryCard({ o, role }: { o: P2POrder; role: "buyer" | "seller" }) {
  const d = o.delivery;
  if (!d) return null;
  const buyer = role === "buyer";
  return (
    <Card className={`space-y-3 p-5 ${buyer ? "!border-emerald-400/50" : ""}`}>
      <div>
        <h2 className="flex items-center gap-2 text-[16px] font-semibold"><Gift size={18} className="text-[var(--accent-strong)]" /> {buyer ? "Your product" : "Automatic delivery"}</h2>
        <p className="mt-0.5 text-[13px] text-[var(--muted)]">{buyer ? "Delivered by the seller. Keep it safe." : o.status === "completed" ? "The buyer can now open this." : "The buyer gets this as soon as you release."}</p>
      </div>
      {d.link && (
        <div className="flex items-center justify-between gap-3 rounded-[14px] border border-[var(--border)] bg-[var(--hover)] px-3 py-2.5">
          <div className="min-w-0"><div className="text-[12px] text-[var(--muted)]">Link</div><div className="truncate font-semibold">{d.link}</div></div>
          <a href={d.link} target="_blank" rel="noopener noreferrer" className="glass-pill flex h-9 shrink-0 items-center gap-1 rounded-full px-3.5 text-[12.5px] font-semibold hover:brightness-110"><ExternalLink size={13} /> Open</a>
        </div>
      )}
      {d.file && (
        <div className="flex items-center justify-between gap-3 rounded-[14px] border border-[var(--border)] bg-[var(--hover)] px-3 py-2.5">
          <div className="min-w-0"><div className="text-[12px] text-[var(--muted)]">File · {kb(d.file.size)}</div><div className="truncate font-semibold">{d.file.name}</div></div>
          {isPdf(d.file)
            ? <PdfButton url={`/api/files/${d.file.id}`} name={d.file.name} className="glass-pill flex h-9 shrink-0 items-center gap-1 rounded-full px-3.5 text-[12.5px] font-semibold hover:brightness-110"><ExternalLink size={13} /> Open PDF</PdfButton>
            : <a href={`/api/files/${d.file.id}`} download={d.file.name} className="glass-pill flex h-9 shrink-0 items-center gap-1 rounded-full px-3.5 text-[12.5px] font-semibold hover:brightness-110"><Download size={13} /> Download</a>}
        </div>
      )}
    </Card>
  );
}

function Steps({ o }: { o: P2POrder }) {
  const reached = o.status === "completed" ? 4 : o.status === "paid" || o.status === "appeal" ? 3 : o.status === "pending_payment" ? 2 : 1;
  const steps = [
    { title: "Order created", note: "Stock held" },
    { title: "Buyer pays", note: "Within the time limit" },
    { title: "Seller releases", note: "After checking money" },
    { title: "Completed", note: "Rate the trade" },
  ];
  return (
    <ol aria-label="Order progress" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {steps.map((st, i) => {
        const n = i + 1;
        const done = o.status !== "cancelled" && n < reached;
        const current = o.status !== "cancelled" && n === reached;
        return (
          <li key={st.title} className={`glass rounded-2xl p-3 ${done ? "!border-emerald-400/50" : current ? "!border-[var(--accent)]" : ""}`}>
            <span className={`mb-1 flex h-7 w-7 items-center justify-center rounded-full text-[13px] font-bold ${done ? "bg-emerald-500 text-white" : current ? "bg-[var(--accent)] text-white" : "border border-[var(--border-strong)] text-[var(--muted)]"}`}>{n}</span>
            <div className="text-sm font-semibold">{st.title}</div>
            <div className="text-[12px] text-[var(--muted)]">{st.note}</div>
          </li>
        );
      })}
    </ol>
  );
}

export default function OrderPage() {
  const { id } = useParams<{ id: string }>();
  const p2p = useP2P();
  const { order, merchant, myRole, now } = p2p;
  const o = order(id);
  const [proof, setProof] = useState<File | null>(null);
  const [checked, setChecked] = useState(false);
  const [appealOpen, setAppealOpen] = useState(false);
  const [extending, setExtending] = useState(false);
  const [reason, setReason] = useState("");
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState(false);
  const [copiedEmail, setCopiedEmail] = useState(false);
  // my chat messages still on their way (instant send): shown at once with a clock
  const outKey = `p2p:${id}`;
  const outbox = useOutbox(outKey);
  // keep the newest message in view when one arrives or is sent
  const chatRef = useRef<HTMLDivElement>(null);
  const count = (o?.messages.length ?? 0) + outbox.length;
  const seen = useRef(0);
  useEffect(() => {
    const el = chatRef.current;
    if (el && count > seen.current) el.scrollTop = el.scrollHeight;
    seen.current = count;
  }, [count]);

  if (!o) return <p className="text-[14px]">Order not found. <Link href="/p2p/orders" className="text-[var(--accent-strong)] underline">My orders</Link></p>;
  const role = myRole(o);
  if (!role) return <p className="text-[14px]">You are not part of this order.</p>;
  const other = merchant(role === "buyer" ? o.sellerId : o.buyerId)!;
  const seller = merchant(o.sellerId)!;
  const left = o.expiresAt - now;
  const payTo = o.paymentMethod === "UPI" ? seller.payTo?.upi : seller.payTo?.bank;
  const pending = stillPending(outbox, o.messages, (m) => ({ id: m.id, mine: m.from === role, text: m.text, files: m.attachments?.map((x) => x.id) ?? [] }));
  const run = async (p: Promise<Result>) => { const r = await p; setErr(r.ok ? "" : r.error); return r.ok; };
  const cancelOrder = (o.status === "paid" || (o.status === "pending_payment" && left > 0)) && (
    <CancelOrder key={o.id + o.status} order={o} market={p2p.s} onConfirm={() => run(p2p.cancel(o))} />
  );

  const extendPayment = async (hours: ExtensionHours) => {
    if (!await ask(extensionPrompt(o.expiresAt, hours))) return;
    setExtending(true);
    try {
      await run(p2p.extendPayment(o.id, hours));
    } finally {
      setExtending(false);
    }
  };

  const headline = {
    pending_payment: role === "buyer" ? `Pay ${inr(o.amount)} to the seller` : `Waiting for ${other.name} to pay`,
    paid: role === "buyer" ? "Payment sent — waiting for the seller" : `${other.name} says they paid ${inr(o.amount)}`,
    appeal: "Appeal in progress — our team is reviewing",
    completed: "Trade completed",
    cancelled: "Order cancelled",
  }[o.status];

  return (
    <div className="space-y-5">
      <Link href="/p2p/orders" className="inline-flex min-h-10 items-center gap-1 text-[14px] font-medium text-[var(--accent-strong)]"><ChevronLeft size={17} /> My orders</Link>

      <div className="flex flex-wrap items-start gap-5">
        <div className="min-w-0 flex-[999_1_560px] space-y-5">
          <Card className="flex flex-wrap items-center justify-between gap-4 p-5">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2 text-[13px] text-[var(--muted)]">
                <span className="font-semibold text-[var(--text)]">{o.ref}</span>
                <Pill tone={STATUS[o.status].tone}>{STATUS[o.status].label}</Pill>
                <span>You are the {role}</span>
              </div>
              <h1 className="text-2xl font-semibold">{headline}</h1>
              {o.status === "cancelled" && <p className="text-[14px] text-[var(--muted)]">{o.cancelReason}. The stock went back to the seller.</p>}
              {o.appealResolution && o.status !== "appeal" && <p className="text-[14px]"><strong>Appeal outcome:</strong> {o.appealResolution}</p>}
              {o.status === "appeal" && <p className="text-[14px] text-[var(--muted)]">Reason: {o.appealReason}. Both sides can still add proof in the chat.</p>}
            </div>
            {o.status === "pending_payment" && (
              <div className={`flex flex-col items-center rounded-[14px] border px-5 py-2.5 ${left < 5 * 60_000 ? "border-rose-400/40 bg-rose-500/10 text-rose-700 dark:text-rose-300" : "border-amber-400/40 bg-amber-500/10 text-amber-800 dark:text-amber-300"}`}>
                <span className="flex items-center gap-1 text-xs font-semibold"><Timer size={13} /> TIME LEFT TO PAY</span>
                <span className="text-[28px] font-bold tabular-nums">{paymentCountdown(left)}</span>
                {!!o.paymentExtensionHours && (
                  <span className="text-center text-xs">Extended by {extensionLabel(o.paymentExtensionHours)} · Due {paymentDeadline(o.expiresAt)}</span>
                )}
              </div>
            )}
          </Card>

          <Steps o={o} />

          <Card className="space-y-4 p-5">
            <h2 className="text-[16px] font-semibold">Order details</h2>
            <dl className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
              <div><dt className="text-[var(--muted)]">Product</dt><dd className="font-semibold">{o.product}</dd></div>
              <div><dt className="text-[var(--muted)]">Quantity</dt><dd className="font-semibold">{o.qty} unit{o.qty === 1 ? "" : "s"}</dd></div>
              <div><dt className="text-[var(--muted)]">Price</dt><dd className="font-semibold">{inr(o.price)} / unit</dd></div>
              <div><dt className="text-[var(--muted)]">{role === "buyer" ? "You pay" : "You receive"}</dt><dd className="text-[19px] font-bold">{inr(o.amount)}</dd></div>
            </dl>
            <div className="border-t border-[var(--border)] pt-4">
              <div className="mb-2 text-[12.5px] text-[var(--muted)]">{role === "buyer" ? "Seller" : "Buyer"}</div>
              <MerchantLine m={other} size={34} />
            </div>
            {o.buyerEmail && (
              <div className="flex items-center justify-between gap-3 rounded-[14px] border border-[var(--border)] bg-[var(--hover)] px-3 py-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Mail size={17} className="shrink-0 text-[var(--accent-strong)]" />
                  <div className="min-w-0"><div className="text-[12px] text-[var(--muted)]">{role === "seller" ? "Activate on" : "Your email for activation"}</div><div className="truncate font-semibold">{o.buyerEmail}</div></div>
                </div>
                {role === "seller" && <button type="button" aria-label="Copy email" onClick={() => { navigator.clipboard?.writeText(o.buyerEmail ?? ""); setCopiedEmail(true); setTimeout(() => setCopiedEmail(false), 1500); }} className="glass-pill flex h-9 shrink-0 items-center gap-1 rounded-full px-3 text-[12.5px] font-semibold hover:brightness-110"><Copy size={13} /> {copiedEmail ? "Copied" : "Copy"}</button>}
              </div>
            )}
          </Card>

          <DeliveryCard o={o} role={role} />
          {role === "buyer" && o.autoDelivery && !o.delivery && o.status !== "cancelled" && (
            <p className="flex items-start gap-2 rounded-[14px] border border-emerald-400/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-800 dark:text-emerald-200"><Zap size={15} className="mt-0.5 shrink-0" /> Delivered automatically once the seller confirms your payment.</p>
          )}

          {/* ---------- buyer: pay ---------- */}
          {role === "buyer" && o.status === "pending_payment" && (
            <Card className="space-y-4 p-5">
              <h2 className="text-[16px] font-semibold">Pay the seller</h2>
              <p className="text-[14px] text-[var(--muted)]">Send exactly <strong className="text-[var(--text)]">{inr(o.amount)}</strong> via {o.paymentMethod}. Check the recipient name in your payment app before sending.</p>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="rounded-[14px] border border-[var(--border)] bg-[var(--hover)] px-3 py-2.5"><div className="text-[12px] text-[var(--muted)]">Method</div><div className="font-semibold">{o.paymentMethod}</div></div>
                <div className="flex items-center justify-between gap-2 rounded-[14px] border border-[var(--border)] bg-[var(--hover)] px-3 py-2.5">
                  <div className="min-w-0"><div className="text-[12px] text-[var(--muted)]">{o.paymentMethod === "UPI" ? "UPI ID" : "Account number and IFSC"}</div><div className="break-all font-semibold">{payTo ?? "Payment details unavailable. Do not transfer money."}</div></div>
                  <button type="button" aria-label="Copy" disabled={!payTo} onClick={async () => {
                    if (!payTo) return;
                    try {
                      await navigator.clipboard.writeText(payTo);
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1500);
                    } catch { setErr("Copy failed. Select the payment details and copy them manually."); }
                  }} className="glass-pill flex h-9 items-center gap-1 rounded-full px-3 text-[12.5px] font-semibold hover:brightness-110"><Copy size={13} /> {copied ? "Copied" : "Copy"}</button>
                </div>
                <div className="rounded-[14px] border border-[var(--border)] bg-[var(--hover)] px-3 py-2.5"><div className="text-[12px] text-[var(--muted)]">Account name</div><div className="font-semibold">{seller.payTo?.accountName ?? "—"}</div></div>
              </div>
              <label className="block text-[13px] font-semibold">
                Payment screenshot (proof)
                <input type="file" accept="image/*,application/pdf" onChange={(e) => setProof(e.target.files?.[0] ?? null)}
                  className="mt-1.5 block w-full rounded-[14px] border border-dashed border-[var(--border-strong)] bg-[var(--input)] p-3 text-sm font-normal" />
              </label>
              {err && <p role="alert" className="text-sm font-medium text-[var(--danger)]">{err}</p>}
              <div className="flex flex-wrap gap-3">
                <button onClick={() => run(p2p.markPaid(o.id, proof ?? undefined))} className="min-h-11 rounded-[14px] bg-[var(--primary)] px-5 text-[15px] font-semibold text-[var(--on-primary)] hover:brightness-90">I have paid — notify seller</button>
                {cancelOrder}
              </div>
              <p className="flex items-start gap-2 rounded-[14px] border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-[12.5px] text-amber-900 dark:text-amber-200"><AlertTriangle size={15} className="mt-0.5 shrink-0" /> Only tap “I have paid” after the money has left your account. False payment claims can get your account suspended.</p>
            </Card>
          )}

          {/* ---------- buyer: waiting ---------- */}
          {role === "buyer" && o.status === "paid" && (
            <Card className="space-y-3 p-5">
              <h2 className="text-[16px] font-semibold">Waiting for the seller to confirm</h2>
              <p className="text-[14px] text-[var(--muted)]">{seller.name} has been notified{o.proofName ? ` and can see your proof (${o.proofName})` : ""}.{seller.avgReleaseMin ? ` They usually release in about ${seller.avgReleaseMin} minutes.` : ""}</p>
              {err && !appealOpen && <p role="alert" className="text-sm font-medium text-[var(--danger)]">{err}</p>}
              {!appealOpen && <div className="flex flex-wrap gap-3">
                {cancelOrder}
                <Button variant="outline" className="!h-11" onClick={() => setAppealOpen(true)}><Scale size={15} /> Open an appeal</Button>
              </div>}
            </Card>
          )}

          {/* ---------- seller: waiting for buyer ---------- */}
          {role === "seller" && o.status === "pending_payment" && (
            <Card className="space-y-2 p-5">
              <h2 className="text-[16px] font-semibold">Buyer has not paid yet</h2>
              <p className="text-[14px] text-[var(--muted)]">{o.qty} unit{o.qty === 1 ? " is" : "s are"} held for this order. Don&apos;t release anything until the buyer marks the order as paid and you see the money in your account. If time runs out, the order is cancelled and the reserved stock becomes available again.</p>
              {left > 0 && o.paymentExtensionHours === 0 && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-4">
                  <div>
                    <h3 className="flex items-center gap-1.5 text-sm font-semibold"><Clock3 size={16} /> Extend payment time</h3>
                    <p className="mt-1 text-[13px] text-[var(--muted)]">You can extend this order once.</p>
                  </div>
                  <div className="flex gap-2">
                    {extensionHours.map((hours) => (
                      <Button key={hours} variant="outline" disabled={extending} onClick={() => extendPayment(hours)}>+{extensionLabel(hours)}</Button>
                    ))}
                  </div>
                </div>
              )}
              {cancelOrder}
              {err && <p role="alert" className="text-sm font-medium text-[var(--danger)]">{err}</p>}
            </Card>
          )}

          {/* ---------- seller: confirm & release ---------- */}
          {role === "seller" && (o.status === "paid" || o.status === "appeal") && (
            <Card className="space-y-4 p-5">
              <div className="flex flex-wrap gap-5">
                <div className="min-w-[200px] flex-1 space-y-2">
                  <h2 className="text-[16px] font-semibold">Buyer&apos;s payment proof</h2>
                  <div className="flex h-40 flex-col items-center justify-center gap-1 rounded-[14px] border border-dashed border-[var(--border-strong)] bg-[var(--hover)] text-[13px] text-[var(--muted)]">
                    {o.proof ? <AttachmentChip a={o.proof} /> : <><Paperclip size={20} /> No proof uploaded</>}
                  </div>
                  <p className="text-[12.5px] text-[var(--muted)]">Marked paid at {o.paidAt ? time(o.paidAt) : "—"}</p>
                </div>
                <div className="min-w-[260px] flex-1 space-y-3">
                  <h2 className="text-[16px] font-semibold">Check before you release</h2>
                  <ul className="list-disc space-y-1.5 pl-5 text-sm">
                    <li>Open your bank or UPI app. A screenshot alone cannot confirm payment.</li>
                    <li>Check that <strong>{payTo ?? "your account"}</strong> received <strong>{inr(o.amount)}</strong>.</li>
                    <li>Check that the sender matches <strong>{other.name}</strong>.</li>
                  </ul>
                  <label className="flex min-h-10 items-start gap-2.5 text-[14px]">
                    <input type="checkbox" checked={checked} onChange={(e) => { setChecked(e.target.checked); setErr(""); }} className="mt-1 h-4 w-4 accent-[var(--accent)]" />
                    I have checked my account and received {inr(o.amount)}
                  </label>
                  {err && <p role="alert" className="text-sm font-medium text-[var(--danger)]">{err}</p>}
                  <div className="flex flex-wrap gap-3">
                    <button onClick={() => { if (!checked) return setErr("Tick the box first — release cannot be undone."); run(p2p.release(o.id)); }}
                      className="min-h-11 rounded-[14px] bg-[var(--primary)] px-5 text-[15px] font-semibold text-[var(--on-primary)] hover:brightness-90">Release {o.qty} unit{o.qty === 1 ? "" : "s"}</button>
                    {!appealOpen && cancelOrder}
                    {o.status === "paid" && !appealOpen && <Button variant="outline" className="!h-11" onClick={() => setAppealOpen(true)}>Payment not received — appeal</Button>}
                  </div>
                </div>
              </div>
            </Card>
          )}

          {/* ---------- appeal form ---------- */}
          {appealOpen && o.status === "paid" && (
            <Card className="space-y-3 p-5">
              <h2 className="text-[16px] font-semibold">Open an appeal</h2>
              <p className="text-sm text-[var(--muted)]">Our support team will look at the chat and both sides&apos; proof, then decide. The goods stay held until then.</p>
              <textarea value={reason} onChange={(e) => { setReason(e.target.value); setErr(""); }} rows={3} placeholder={role === "buyer" ? "e.g. I paid 25 minutes ago but the seller is not responding" : "e.g. The money has not arrived in my account"} className={inputCls} aria-label="Reason for appeal" />
              {err && <p role="alert" className="text-sm font-medium text-[var(--danger)]">{err}</p>}
              <div className="flex gap-3">
                <Button variant="danger" className="!h-11" onClick={async () => { if (await run(p2p.appeal(o.id, reason))) setAppealOpen(false); }}>Submit appeal</Button>
                <Button variant="ghost" className="!h-11" onClick={() => setAppealOpen(false)}>Back</Button>
              </div>
            </Card>
          )}

          {/* ---------- completed ---------- */}
          {o.status === "completed" && (
            <Card className="space-y-3 p-5">
              <h2 className="flex items-center gap-2 text-[16px] font-semibold"><CheckCircle2 size={19} className="text-emerald-500" /> Released {o.releasedAt ? `at ${time(o.releasedAt)}` : ""}</h2>
              <p className="text-[14px] text-[var(--muted)]">{role === "buyer" ? `${seller.name} confirmed your payment and released ${o.qty} unit${o.qty === 1 ? "" : "s"}.` : o.autoDelivery ? `You released ${o.qty} unit${o.qty === 1 ? "" : "s"} to ${other.name}. They got the product automatically.` : `You released ${o.qty} unit${o.qty === 1 ? "" : "s"} to ${other.name}. Ship them as per your terms.`}</p>
              {role === "buyer" && !o.rating && (
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-[14px] font-medium">How was this seller?</span>
                  <Button variant="outline" className="!h-10" onClick={() => run(p2p.rate(o.id, true))}><ThumbsUp size={15} /> Good</Button>
                  <Button variant="outline" className="!h-10" onClick={() => run(p2p.rate(o.id, false))}><ThumbsDown size={15} /> Bad</Button>
                </div>
              )}
              {o.rating && <p className="text-sm text-[var(--muted)]">Rating given: {o.rating === "positive" ? "👍 Good" : "👎 Bad"}</p>}
            </Card>
          )}

          {o.status === "cancelled" && (
            <Card className="flex items-center gap-2 p-5 text-[14px] text-[var(--muted)]"><XCircle size={18} /> {o.paidAt ? "No automatic refund." : "This order is closed."}</Card>
          )}

        </div>

        {/* ---------- chat ---------- */}
        <aside aria-label="Order chat" className="glass flex min-w-0 flex-[1_1_340px] flex-col overflow-hidden rounded-2xl">
          <div className="border-b border-[var(--border)] px-4 py-3 text-[15px] font-semibold">Chat with {other.name}</div>
          <Sponsored slot="all-chats" />
          <div ref={chatRef} className="chat-wallpaper scroll-thin flex max-h-[520px] min-h-[360px] flex-col gap-2 overflow-y-auto p-4">
            {o.messages.map((m) => {
              if (m.from === "system") return <p key={m.id} className="self-center rounded-full border border-[var(--border)] bg-[var(--panel-solid)] px-3 py-1 text-center text-[12px] text-[var(--muted)]">{m.text}</p>;
              const mine = m.from === role;
              return (
                <div key={m.id} className={`max-w-[80%] rounded-2xl px-3 py-1.5 text-[14px] ${!m.attachments?.length && isBare(m.text) ? "" : "shadow-sm"} ${mine ? "self-end" : "self-start"} ${!m.attachments?.length && isBare(m.text) ? "" : mine ? "bg-[var(--bubble-out)]" : "bg-[var(--bubble-in)]"}`}>
                  {m.text && <RichText text={m.text} />}
                  {m.attachments?.map((x) => <AttachmentChip key={x.id} a={x} />)}
                  <div className="mt-0.5 text-right text-[11px] text-[var(--muted)]">{time(m.at)}</div>
                </div>
              );
            })}
            {pending.map((it) => (
              <div key={it.tmpId} className={`max-w-[80%] self-end rounded-2xl bg-[var(--bubble-out)] px-3 py-1.5 text-[14px] shadow-sm ${it.state === "sending" ? "opacity-80" : ""}`}>
                {it.text && <RichText text={it.text} />}
                {it.attachments.map((x) => <AttachmentChip key={x.id} a={x} />)}
                <div className="mt-0.5 flex items-center justify-end gap-1 text-[11px] text-[var(--muted)]">
                  {time(it.createdAt)}
                  {it.state === "sending" && <Clock3 size={12} className="animate-pulse" aria-label="Sending" />}
                  {it.state === "sent" && <Check size={14} />}
                </div>
                {it.state === "failed" && (
                  <div className="mt-1 flex items-center gap-2 border-t border-rose-300/50 pt-1 text-[12px] text-rose-600 dark:text-rose-300">
                    <span className="min-w-0 flex-1">Not sent{it.error ? ` · ${it.error}` : ""}</span>
                    <button onClick={() => retryItem(outKey, it.tmpId)} className="flex shrink-0 items-center gap-1 font-semibold"><RotateCw size={12} /> Retry</button>
                    <button onClick={() => discardItem(outKey, it.tmpId)} aria-label="Delete this message" title="Delete" className="shrink-0 rounded-full p-0.5 hover:bg-rose-500/10"><X size={13} /></button>
                  </div>
                )}
              </div>
            ))}
          </div>
          {role === "buyer" && p2p.s.ads.some(a => a.merchantId === o.sellerId && a.side === "sell" && a.online) &&
            <nav className="flex flex-wrap items-center gap-4 px-3 py-2 text-sm font-semibold text-[var(--accent-strong)]">
              <Link href={"/p2p/merchant/" + seller.id}>Catalog</Link>
              <Link href={"/p2p/merchant/" + seller.id + "?tab=cart"}>Cart</Link>
              {seller.shopBot !== false && shopChatMode(p2p.me, seller) && <Link className="ml-auto" href={
                shopChatMode(p2p.me, seller) === "shopping" ? "/p2p/shop-chat/" + encodeURIComponent(seller.id) :
                (p2p.me.kind === "team" ? "/people" : p2p.me.kind === "customer" ? "/c/people" : "/portal/people") + "?" +
                new URLSearchParams({ u: seller.id, name: seller.name, role: seller.kind, catalog: "1" })}>Shop menu →</Link>}
            </nav>}
          {o.status === "cancelled"
            ? <p className="border-t border-[var(--border)] px-4 py-3 text-center text-[13px] text-[var(--muted)]">This order was cancelled.</p>
            : <Composer draftId={outKey} modes={[{ id: "p2p", kind: "customer", label: "Message", hint: "Text, photos, videos, documents or a voice note" }]}
                onSend={async (_m, text, att) => {
                  // the bubble shows at once and says itself if it didn't go, so the box clears right away
                  sendNow(outKey, { text, attachments: att }, o.messages.map((m) => m.id), () => p2p.send(o.id, text, att.map((x) => x.id)));
                }} />}
        </aside>
      </div>
    </div>
  );
}
