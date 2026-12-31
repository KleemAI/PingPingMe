"use client";

import Link from "next/link";
import { useEffect,useMemo, useState } from "react";
import { savedShops } from "@/mobile/src/shared/sellerShop";
import { firstPlanId, offer } from "@/mobile/src/shared/p2pMoney";
import { Megaphone, Search, ShoppingCart, Store } from "lucide-react";
import Sponsored from "@/components/Sponsored";
import { dwell,useFeed } from "@/mobile/src/shared/useFeed";
import { arrange, marketContext, marketInterest, marketResults, type MarketPromotion } from "@/mobile/src/shared/advertising";
import { canSellAs, inr, useP2P } from "@/lib/p2p/store";
import type { PaymentMethod } from "@/lib/p2p/types";
import { Empty, inputCls } from "@/components/ui";
import { DeliveryLine, InstantBadge, ListingImage, SellerHandle } from "./_components/bits";

const METHODS: PaymentMethod[] = ["UPI", "IMPS", "Bank transfer"];

export default function P2PMarket() {
  const { s, merchant, canSell } = useP2P();
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [product, setProduct] = useState("All");
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<"" | PaymentMethod>("");
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [promotion, setPromotion] = useState<MarketPromotion|null>(null);
  const [q, setQ] = useState("");
  const context=marketContext(q,product);
  const term = q.trim().toLowerCase();

  const products = useMemo(() => ["All", ...Array.from(new Set(s.ads.map((a) => a.product)))], [s.ads]);
  const amt = Number(amount.replace(/[^\d]/g, "")) || 0;

  // Buy tab shows ads of people SELLING; Sell tab shows ads of people BUYING.
  const results = s.ads
    .filter((a) => a.online && a.merchantId !== s.meId && a.side === (side === "buy" ? "sell" : "buy") && a.availableQty > 0)
    .filter((a) => product === "All" || a.product === product)
    .filter((a) => !term || a.product.toLowerCase().includes(term) || (a.category ?? "").toLowerCase().includes(term) || (merchant(a.merchantId)?.name ?? "").toLowerCase().includes(term))
    .filter((a) => !amt || (amt >= a.minAmount && amt <= a.maxAmount))
    .filter((a) => !method || a.payments.includes(method))
    .filter((a) => !verifiedOnly || merchant(a.merchantId)?.verified)
    // a seller who is not allowed to sell (unverified customer) is hidden from the market
    .filter((a) => a.side !== "sell" || canSellAs(merchant(a.merchantId)!))
    .sort((a, b) => Number(b.featured) - Number(a.featured) || (side === "buy" ? a.price - b.price : b.price - a.price));
  const [similar,setSimilar]=useState<string>();
  useEffect(()=>{setSimilar(new URLSearchParams(location.search).get("similar")||undefined);},[]);
  const feed=useFeed(fetch,s.meId,similar);
  const { items: ads, sponsoredId } = marketResults(side==="buy"?arrange(results,feed.feed,feed.mode,similar):results, promotion);
  useEffect(()=>{
    const tracking=new Map<Element,(on:boolean)=>void>();
    const observer=new IntersectionObserver(entries=>{
      for(const e of entries){
        const item=s.ads.find(x=>x.id===e.target.getAttribute("data-offer"));
        if(!item||item.merchantId===s.meId)continue;
        if(!tracking.has(e.target))tracking.set(e.target,dwell(fetch,s.meId,(item.category??"")+" "+item.product,item.id,false));
        tracking.get(e.target)?.(!document.hidden&&e.intersectionRatio>=.6);
      }
    },{threshold:.6});
    const observe=()=>{observer.disconnect();tracking.forEach(fn=>fn(false));document.querySelectorAll("[data-offer]").forEach(el=>observer.observe(el));};
    observe();document.addEventListener("visibilitychange",observe);
    return ()=>{observer.disconnect();tracking.forEach(fn=>fn(false));document.removeEventListener("visibilitychange",observe);};
  },[s.ads,s.meId,feed.feed.scores,feed.mode,side,term,product,promotion]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">P2P market</h1>
          <p className="mt-1 max-w-2xl text-[14px] text-[var(--muted)]">Buy directly from verified sellers. When you place an order the stock is held for you; the seller releases it after your payment reaches them.</p>
        </div>
        <div role="group" aria-label="Buy or sell" className="glass flex rounded-2xl p-1">
          {(["buy", "sell"] as const).map((x) => (
            <button key={x} aria-pressed={side === x} onClick={() => setSide(x)}
              className={`min-h-11 rounded-xl px-7 text-[15px] font-semibold capitalize transition ${side === x ? "chip-on" : "text-[var(--muted)] hover:text-[var(--text)]"}`}>
              {x}
            </button>
          ))}
        </div>
      </div>

      {!!s.cart?.length && <nav aria-label="Saved carts" className="flex flex-wrap items-center gap-2">
        {savedShops(s).map(shop => (
          <Link key={shop.id} href={`/p2p/merchant/${shop.id}?tab=cart`} className="flex min-h-11 items-center gap-2 rounded-xl bg-[var(--accent-soft)] px-4 text-sm font-semibold text-[var(--accent-strong)]">
            <ShoppingCart size={16} />{shop.name} · Cart ({shop.count})
          </Link>
        ))}
      </nav>}
      <label className="glass flex h-12 items-center gap-2.5 rounded-[14px] px-4 focus-within:border-[var(--accent)]">
        <Search size={18} className="shrink-0 text-[var(--muted)]" />
        <input value={q} onChange={(e) => {setQ(e.target.value); marketInterest(s.meId,e.target.value,fetch);}} placeholder="Search products or sellers" aria-label="Search products or sellers"
          className="h-full min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-[var(--muted)]" />
      </label>

      <Sponsored context={context} slot="market" onPromotion={setPromotion} />
      <div className="scroll-thin flex gap-2 overflow-x-auto pb-1">
        {products.map((p) => (
          <button key={p} onClick={() => {setProduct(p);marketInterest(s.meId,p,fetch,"category");}}
            className={`min-h-10 shrink-0 rounded-xl border px-4 text-sm transition ${product === p ? "chip-on border-transparent font-semibold" : "border-[var(--border-strong)] bg-[var(--input)] font-medium hover:bg-[var(--active)]"}`}>
            {p}
          </button>
        ))}
      </div>

      <section aria-label="Filters" className="glass flex flex-wrap items-end gap-4 rounded-2xl p-4">
        <label className="w-44 text-[12.5px] font-semibold text-[var(--muted)]">
          Amount (₹)
          <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="numeric" placeholder="e.g. 20000" className={`${inputCls} mt-1.5 h-10`} />
        </label>
        <label className="w-44 text-[12.5px] font-semibold text-[var(--muted)]">
          Payment
          <select value={method} onChange={(e) => setMethod(e.target.value as "" | PaymentMethod)} className={`${inputCls} mt-1.5 h-10`}>
            <option value="">All methods</option>
            {METHODS.map((m) => <option key={m}>{m}</option>)}
          </select>
        </label>
        <label className="flex h-10 items-center gap-2 text-[14px]">
          <input type="checkbox" checked={verifiedOnly} onChange={(e) => setVerifiedOnly(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
          Verified only
        </label>
      </section>

      <div className="flex flex-wrap items-center gap-2 rounded-[14px] border border-[var(--accent)]/25 bg-[var(--accent-soft)] px-4 py-3 text-sm">
        <strong className="font-semibold">How it works:</strong>
        <span>1. Pick a product</span><span aria-hidden>→</span>
        <span>2. {side === "buy" ? "Pay the seller within the time shown" : "Buyer pays you"}</span><span aria-hidden>→</span>
        <span>3. {side === "buy" ? "Seller releases your goods" : "You check the money and release"}</span><span aria-hidden>→</span>
        <span>Problem? Open an appeal</span>
      </div>

      {side === "sell" && !canSell && (
        <div role="note" className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-amber-400/40 bg-amber-500/10 px-4 py-3 text-[14px] text-amber-900 dark:text-amber-200">
          <span className="font-semibold">Selling unlocks after verification is complete.</span>
          <Link href="/p2p/verification" className="font-semibold underline">See your status →</Link>
        </div>
      )}

      {side==="buy"&&<nav aria-label="Product recommendations" className="flex gap-2 overflow-x-auto py-2">{feed.tabs.map(t=><button key={t} aria-pressed={feed.mode===t} onClick={()=>{feed.select(t);feed.reload();}} className="whitespace-nowrap rounded-full border px-4 py-2 text-sm aria-pressed:bg-indigo-600 aria-pressed:text-white">{t}</button>)}</nav>}
      <div className="flex items-center justify-between">
        <h2 className="text-[16px] font-semibold">{side === "buy" ? "Sellers offering products" : "Buyers looking for products"}</h2>
        <span className="text-[13px] text-[var(--muted)]">{ads.length} {ads.length === 1 ? "product" : "products"}</span>
      </div>

      {ads.length === 0 && (
        <div className="glass rounded-2xl">
          <Empty icon={Store} title="No products match" text="Try another product, amount or payment method." />
        </div>
      )}

      <div className="grid gap-3.5 lg:grid-cols-2">
        {ads.map((a) => {
          const m = merchant(a.merchantId)!;
          const sponsored = a.id === sponsoredId;
          const isNew = Date.now() - a.createdAt < 7 * 86_400_000;
          return (
            <article data-offer={a.id} key={a.id} className={`glass flex min-w-0 flex-col gap-3 rounded-2xl p-4 ${sponsored ? "border-[var(--accent-strong)]!" : a.featured ? "!border-amber-400/50" : ""}`}>
              <div className="flex gap-3.5">
                <ListingImage ad={a} size={108} />
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <div>
                    {sponsored ? (
                      <span className="mb-1 inline-flex items-center gap-1.5 rounded-lg bg-[var(--accent-soft)] px-2 py-1 text-xs font-semibold text-[var(--accent-strong)]">
                        <Megaphone size={14} aria-hidden/>Sponsored
                      </span>
                    ) : <div className="text-[12px] font-bold uppercase tracking-[0.08em] text-[var(--muted)]">{a.featured ? "Featured:" : (a.category ?? "Product")}</div>}
                    <div className="flex flex-wrap items-center gap-1.5">
                      <h3 className="line-clamp-2 text-lg font-semibold leading-snug">{a.product}</h3>
                      {isNew && <span className="rounded-full border border-[var(--border)] bg-[var(--input)] px-2 py-px text-xs font-semibold">New</span>}
                      {a.autoDelivery && <InstantBadge />}
                    </div>
                  </div>
                  <SellerHandle m={m} shop={a.side === "sell"} />
                  <div className="h-px bg-[var(--border)]" />
                  <DeliveryLine m={m} />
                </div>
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-0.5 px-1 text-[12.5px] text-[var(--muted)]">
                <span>Limit <span className="text-[var(--text)]">{inr(a.minAmount)} – {inr(a.maxAmount)}</span></span>
                <span>{side === "buy" ? "Available" : "Wants"} <span className="text-[var(--text)]">{a.availableQty} units</span></span>
                <span>{a.payments.join(" · ")} · pay within {a.payWindowMin} min</span>
              </div>
              <div className="mt-auto flex flex-wrap items-center gap-2 border-t border-[var(--border)] pt-3">
                <span className="text-[22px] font-semibold tabular-nums">{inr(offer(a, firstPlanId(a)).price)}</span>
                <span className="text-[14px] text-[var(--muted)]">{a.unit ?? "/ unit"}</span>
                <Link href={`/p2p/trade/${a.id}`} aria-label={`${side === "buy" ? "Buy" : "Sell"} ${a.product}`}
                  onClick={sponsored ? promotion?.click : undefined}
                  className="ml-auto flex min-h-11 items-center justify-center rounded-xl bg-[var(--primary)] px-6 text-[var(--on-primary)] text-[15px] font-semibold transition hover:brightness-110">
                  View
                </Link>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
