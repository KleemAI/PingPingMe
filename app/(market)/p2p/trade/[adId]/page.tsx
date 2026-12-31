"use client";

import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useState,useEffect } from "react";
import Sponsored from "@/components/Sponsored";
import { dwell } from "@/mobile/src/shared/useFeed";
import { marketTopics } from "@/mobile/src/shared/advertising";
import { firstPlanId, offer, subtotal } from "@/mobile/src/shared/p2pMoney";
import { ChevronLeft, Clock, Mail, ShieldCheck } from "lucide-react";
import { inr, isEmail, SELL_BLOCKED, useP2P } from "@/lib/p2p/store";
import type { PaymentMethod } from "@/lib/p2p/types";
import { Card, inputCls } from "@/components/ui";
import { DeliveryLine, InstantBadge, ListingImage, MerchantLine } from "../../_components/bits";

export default function TradePage() {
  const { adId } = useParams<{ adId: string }>();
  const router = useRouter();
  const query = useSearchParams();
  const fromCart = query.get("cart") === "1";
  const { ad, merchant, placeOrder, s, canSell } = useP2P();
  const a = ad(adId);
  useEffect(()=>{if(!a?.product||a.merchantId===s.meId)return; const track=dwell(fetch,s.meId,(a.category??"")+" "+a.product,a.id);
    const update=()=>track(!document.hidden);
    update();document.addEventListener("visibilitychange",update);
    return ()=>{track(false);document.removeEventListener("visibilitychange",update);};
  },[s.meId,a]);
  // a listing with plans (e.g. 1 month · 3 months): the order is for one plan, at that plan's price
  const [planId, setPlanId] = useState(() => a ? firstPlanId(a, query.get("plan") ?? undefined) : "");
  const saved = fromCart && s.cart?.find(row => row.adId === adId && row.planId === planId);
  const [qty, setQty] = useState(() => String(saved ? saved.qty : a ? offer(a, planId).min : 1));
  const [method, setMethod] = useState<PaymentMethod | "">(a?.payments[0] ?? "");
  const [email, setEmail] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  if (!a) {
    return <p className="text-[14px]">This product is no longer available. <Link href="/p2p" className="text-[var(--accent-strong)] underline">Back to the market</Link></p>;
  }
  const m = merchant(a.merchantId)!;
  const iBuy = a.side === "sell";
  const { plan, price, available, min: minQty, max: maxQty } = offer(a, planId);
  const cartChanged = fromCart && (!saved || saved.qty !== Number(qty));
  const n = Number(qty);
  const total = Number.isFinite(n) ? subtotal(price, n) : 0;

  const own = a.merchantId === s.meId;
  const context=marketTopics((a.category??"")+" "+a.product)[0];
  const blocked = !iBuy && !canSell;
  const askEmail = iBuy && !!a.askEmail;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!available || cartChanged || busy) return;
    if (!Number.isInteger(n) || n < minQty || n > maxQty) return setErr("Check the quantity and available stock");
    if (!method || !a.payments.includes(method)) return setErr("Pick a payment method");
    const mail = email.trim().toLowerCase();
    if (askEmail && !mail) return setErr("Enter the email for activation");
    if (askEmail && !isEmail(mail)) return setErr("Enter a valid email for activation");
    setBusy(true);
    const r = await placeOrder(a.id, n, method, askEmail ? mail : undefined, plan?.id, fromCart);
    // on success the button stays disabled until the order page opens (no second order by a double tap)
    if (!r.ok) { setBusy(false); return setErr(r.error); }
    router.push(`/p2p/order/${r.id}`);
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <Link href={fromCart ? `/p2p/merchant/${m.id}?tab=cart` : "/p2p"} aria-label={fromCart ? "Back to cart" : "Back to market"} className="glass flex h-10 w-10 shrink-0 items-center justify-center rounded-full hover:bg-[var(--hover)]"><ChevronLeft size={19} /></Link>
        <div>
          <div className="text-[22px] font-extrabold leading-tight">Checkout</div>
          <div className="text-[13px] text-[var(--muted)]">Step 1 of 3</div>
        </div>
      </div>
      {!own&&!fromCart&&context&&<Sponsored slot="market" context={context} currentProduct={a.id}/>}
      <ol aria-label="Checkout steps" className="flex items-center gap-2 text-[13px]">
        {["Review", "Pay seller", "Delivery"].map((label, i) => (
          <li key={label} className="flex flex-1 items-center gap-2 last:flex-none">
            <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[12.5px] font-bold ${i === 0 ? "bg-[var(--accent)] text-white" : "border border-[var(--border-strong)] text-[var(--muted)]"}`}>{i + 1}</span>
            <span className={i === 0 ? "font-semibold" : "text-[var(--muted)]"}>{label}</span>
            {i < 2 && <span aria-hidden className="h-px flex-1 bg-[var(--border-strong)]" />}
          </li>
        ))}
      </ol>
      <Card className="flex items-center gap-4 p-3">
        <ListingImage ad={a} size={84} />
        <div className="min-w-0 flex-1">
          <div className="text-[12px] font-bold uppercase tracking-[0.08em] text-[var(--muted)]">{a.category ?? "Product"}</div>
          <div className="truncate text-lg font-semibold">{a.product}</div>
          <DeliveryLine m={m} />
          {iBuy && a.autoDelivery && <div className="mt-1"><InstantBadge /></div>}
        </div>
        <div className="shrink-0 pr-2 text-right">
          <div className="text-[20px] font-bold">{inr(price)}</div>
          <div className="text-[12.5px] text-[var(--muted)]">{a.unit ?? "/ unit"}</div>
        </div>
      </Card>
      <div className="flex flex-wrap items-start gap-5">
        <Card className="min-w-[300px] flex-[2] p-5">
          <h1 className="mb-4 text-[20px] font-bold">{iBuy ? "Buy" : "Sell"} {a.product}</h1>
          <form onSubmit={submit} className="space-y-4" noValidate>
            {!!a.plans?.length && (
              <fieldset disabled={fromCart}>
                <legend className="mb-1.5 text-[13px] font-semibold">Plan</legend>
                <div className="flex flex-wrap gap-2">
                  {a.plans.map((p) => (
                    <label key={p.id} className={`flex min-h-11 items-center gap-2 rounded-[14px] border-[1.5px] px-4 text-[14px] transition ${p.soldOut ? "cursor-not-allowed opacity-50" : "cursor-pointer"} ${planId === p.id ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold" : "border-[var(--border-strong)] bg-[var(--input)] hover:bg-[var(--hover)]"}`}>
                      <input type="radio" name="plan" disabled={p.soldOut} checked={planId === p.id} onChange={() => { setPlanId(p.id); setQty(String(offer(a, p.id).min)); setErr(""); }} className="accent-[var(--accent)]" />
                      {p.label} · {inr(p.price)}{p.soldOut ? " · sold out" : ""}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <label className="block text-[13px] font-semibold">
              Quantity (units)
              <input readOnly={fromCart} value={qty} onChange={(e) => { setQty(e.target.value.replace(/[^\d]/g, "")); setErr(""); }} inputMode="numeric"
                className={`${inputCls} mt-1.5 h-12 max-w-[220px] border-[var(--accent)] text-[17px] font-semibold`} aria-describedby="qty-hint" />
              <span id="qty-hint" className="mt-1 block text-[12.5px] font-normal text-[var(--muted)]">{available ? `Between ${minQty} and ${maxQty} units for this product` : "This option is unavailable."}</span>
            </label>
            <fieldset>
              <legend className="mb-1.5 text-[13px] font-semibold">{iBuy ? "You will pay with" : "Buyer will pay you with"}</legend>
              <div className="flex flex-wrap gap-2">
                {a.payments.map((p) => (
                  <label key={p} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-[14px] border-[1.5px] px-4 text-[14px] transition ${method === p ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold" : "border-[var(--border-strong)] bg-[var(--input)] hover:bg-[var(--hover)]"}`}>
                    <input type="radio" name="method" checked={method === p} onChange={() => { setMethod(p); setErr(""); }} className="accent-[var(--accent)]" />
                    {p}
                  </label>
                ))}
              </div>
            </fieldset>
            {askEmail && (
              <label className="block text-[13px] font-semibold">
                Email for activation
                <span className="relative mt-1.5 block">
                  <Mail size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--muted)]" />
                  <input type="email" value={email} onChange={(e) => { setEmail(e.target.value); setErr(""); }} required maxLength={254} autoComplete="email" inputMode="email"
                    placeholder="you@example.com" className={`${inputCls} h-12 pl-10 text-[15px]`} aria-describedby="email-hint" />
                </span>
                <span id="email-hint" className="mt-1 block text-[12.5px] font-normal text-[var(--muted)]">The seller uses it to activate your product.</span>
              </label>
            )}
            <div className="flex items-center justify-between rounded-[14px] border border-[var(--border)] bg-[var(--hover)] px-4 py-3">
              <span className="text-[14px] text-[var(--muted)]">{iBuy ? "You pay" : "You receive"}</span>
              <span className="text-2xl font-semibold">{inr(total)}</span>
            </div>
            {err && <p role="alert" className="text-sm font-medium text-[var(--danger)]">{err}</p>}
            {own && <p className="text-sm text-[var(--muted)]">This is your own product.</p>}
            {blocked && (
              <p role="note" className="rounded-[14px] border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
                {SELL_BLOCKED} <Link href="/p2p/verification" className="font-semibold underline">See your status</Link>
              </p>
            )}
            {fromCart && <Link className="block text-sm font-semibold text-[var(--accent-strong)] underline" href={`/p2p/merchant/${m.id}?tab=cart`}>{cartChanged ? "Your cart changed. Review your cart" : "Edit quantity in cart"}</Link>}
            <button type="submit" disabled={own || blocked || busy || !available || cartChanged}
              className="flex min-h-14 w-full items-center justify-center rounded-[16px] bg-[var(--primary)] text-[17px] font-extrabold text-[var(--on-primary)] shadow-[var(--pill-glow)] transition hover:brightness-90 disabled:cursor-not-allowed disabled:opacity-45">
              {iBuy ? `Buy ${n > 0 ? n : ""} for ${inr(total)}` : `Sell ${n > 0 ? n : ""} for ${inr(total)}`}
            </button>
            <p className="flex items-start gap-2 text-[12.5px] text-[var(--muted)]">
              <ShieldCheck size={15} className="mt-0.5 shrink-0 text-[var(--accent-strong)]" />
              {iBuy ? `The units are held for you as soon as you place the order. Pay within ${a.payWindowMin} minutes or the order is cancelled automatically.${a.autoDelivery ? " Your product is delivered automatically once the seller confirms your payment." : ""}` : `The buyer must pay within ${a.payWindowMin} minutes. Release only after the money reaches your account.`}
            </p>
          </form>
        </Card>

        <Card className="min-w-[280px] flex-1 space-y-4 p-5">
          <MerchantLine m={m} />
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div><dt className="text-[var(--muted)]">Price</dt><dd className="font-semibold">{inr(price)} / unit</dd></div>
            <div><dt className="text-[var(--muted)]">Available</dt><dd className="font-semibold">{a.availableQty} units</dd></div>
            <div><dt className="text-[var(--muted)]">Limit</dt><dd className="font-semibold">{inr(a.minAmount)} – {inr(a.maxAmount)}</dd></div>
            <div><dt className="text-[var(--muted)]">Payment time</dt><dd className="flex items-center gap-1 font-semibold"><Clock size={13} /> {a.payWindowMin} min</dd></div>
            <div><dt className="text-[var(--muted)]">Avg. release</dt><dd className="font-semibold">{m.avgReleaseMin} min</dd></div>
          </dl>
          {a.terms && (
            <div className="rounded-[14px] border border-[var(--border)] bg-[var(--note)] px-3 py-2 text-[13px]">
              <div className="font-semibold">Seller&apos;s terms</div>
              {a.terms}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
