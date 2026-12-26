"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useState } from "react";
import { ChevronLeft, ChevronRight, Circle, CircleDot, Headphones, History, MessageCircle, Minus, Plus, Search, ShoppingCart, Store, Trash2 } from "lucide-react";
import { inr, STATUS, useP2P } from "@/lib/p2p/store";
import type { P2PAd } from "@/lib/p2p/types";
import { Button, Card, Empty, Pill, inputCls } from "@/components/ui";
import { cartLine, firstPlanId, offer } from "@/mobile/src/shared/p2pMoney";
import { shopChatMode, filterCatalog, shopView, type CartItem } from "@/mobile/src/shared/sellerShop";
import { DeliveryLine, InstantBadge, ListingImage, MerchantLine } from "../../_components/bits";

const shopIcons = { catalog: Store, cart: ShoppingCart, support: Headphones, history: History };
const primary = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[var(--primary)] px-5 text-sm font-semibold text-[var(--on-primary)] hover:brightness-95";
const link = "inline-flex min-h-10 items-center gap-2 text-sm font-semibold text-[var(--accent-strong)] hover:underline";

export default function MerchantPage() {
  const { id } = useParams<{ id: string }>();
  const requested = useSearchParams().get("tab") ?? undefined;
  const { s, merchant, me } = useP2P();
  const m = merchant(id);
  const { tab, tabs, own, products, categories, buying, cart, history } = shopView(s, id, requested);
  const [category, setCategory] = useState("");
  const [query, setQuery] = useState("");
  const selected = categories.includes(category) ? category : "";
  const list = filterCatalog(products, selected, query);
  const path = `/p2p/merchant/${encodeURIComponent(id)}`;
  const chatPath = me.kind === "team" ? "/people" : me.kind === "customer" ? "/c/people" : "/portal/people";
  const mode = m && products.length ? shopChatMode(me, m) : null;
  const chat = mode === "shopping" ? "/p2p/shop-chat/" + encodeURIComponent(id) : m && mode === "personal"
    ? chatPath + "?" + new URLSearchParams({ u: m.id, name: m.name, role: m.kind, catalog: m.shopBot === false ? "" : "1" }) : null;
  const back = <Link href="/p2p" className={link}><ChevronLeft size={17} />Back to market</Link>;
  if (!m && !cart.length) return <>{back}<Empty icon={Store} title="This shop is unavailable" /></>;
  return (
    <div className="space-y-4">
      {back}
      <Card className="overflow-hidden">
        <div className="relative isolate flex flex-wrap items-center justify-between gap-4 overflow-hidden bg-linear-[112deg,#102d56,#174982_72%,#156795] p-5 text-white sm:p-6">
          <div aria-hidden className="absolute -top-32 -right-12 -z-10 size-80 rounded-full border-[42px] border-white/5" />
          <div className="min-w-0 space-y-3">
            <h1 className="flex items-center gap-2 text-xs font-semibold tracking-wider text-blue-100 uppercase">
              <Store size={16} />{own ? "My shop preview" : "Seller shop"}
              <span aria-hidden>·</span> {products.length} {products.length === 1 ? "product" : "products"}
            </h1>
            {m ? <MerchantLine m={m} size={52} link={false} banner /> : <p>Shop unavailable</p>}
          </div>
          {(own || chat) && <Link href={own ? "/p2p/ads" : chat!} className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-white px-5 text-sm font-semibold text-[#123963] hover:bg-blue-50 max-sm:w-full">
            {own ? <>Manage products <ChevronRight size={17} /></> : <><MessageCircle size={17} />{mode === "shopping" ? "Shop menu" : "Chat with seller"}</>}
          </Link>}
        </div>
        {!!m?.sales && <div className="px-5 py-2"><DeliveryLine m={m} /></div>}
        {!own && <nav aria-label="Shop sections" className="grid grid-cols-[1fr_1fr_1fr_1.35fr] sm:grid-cols-4">
          {tabs.map(t => {
            const Icon = shopIcons[t.id];
            return <Link key={t.id} href={path + "?tab=" + t.id} scroll={false} aria-current={tab === t.id ? "page" : undefined}
              className={`flex min-h-14 flex-col items-center justify-center gap-1 border-b-[3px] px-1 pt-3 pb-2 text-center text-xs sm:flex-row sm:gap-2 sm:text-sm ${tab === t.id ? "border-[var(--accent)] font-semibold text-[var(--accent-strong)]" : "border-transparent text-[var(--muted)] hover:bg-[var(--hover)]"}`}>
              <span className={t.id === "cart" && cart.length ? "relative sm:mr-2" : "relative"}>
                <Icon size={18} />
                {t.id === "cart" && cart.length > 0 && <span className="absolute -top-2 left-3 grid min-w-4 place-items-center rounded-full bg-[var(--primary)] px-1 text-[11px] leading-4 font-bold text-[var(--on-primary)]">{cart.length}</span>}
              </span>
              {t.label}
            </Link>;
          })}
        </nav>}
      </Card>

      {tab === "catalog" && <>
        {products.length > 0 && <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-[180px] flex-1 max-sm:basis-full">
            <Search className="absolute left-3 top-3 text-[var(--muted)]" size={18} />
            <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search this shop" aria-label="Search this shop" className={`${inputCls} h-11 pl-10`} />
          </label>
          {categories.length > 1 && ["", ...categories].map(c => <button key={c} aria-pressed={c === selected} onClick={() => setCategory(c)}
            className={`min-h-11 max-w-full rounded-full border px-4 text-sm font-semibold wrap-anywhere ${selected === c ? "border-transparent bg-[var(--primary)] text-[var(--on-primary)]" : "border-[var(--border)] bg-[var(--panel-solid)] hover:bg-[var(--hover)]"}`}>{c || "All products"}</button>)}
        </div>}
        {!list.length && <Empty icon={Store} title={products.length ? "No matching products" : "No products for sale"} text={products.length ? "Try another category or search." : own ? "Your published sell listings will appear here." : undefined} />}
        <div className="grid gap-4 lg:grid-cols-2">
          {list.map(ad => <Product key={ad.id} ad={ad} own={own} cart={cart} />)}
        </div>
        {!!buying.length && <details className="glass rounded-2xl p-4">
          <summary className="cursor-pointer font-semibold">Also looking to buy ({buying.length})</summary>
          {buying.map(a => <div key={a.id} className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <span>{a.product} · {inr(a.price)} · {a.availableQty} wanted</span>
            {!own && a.availableQty > 0 && <Link className={link} href={`/p2p/trade/${a.id}`}>Sell</Link>}
          </div>)}
        </details>}
      </>}

      {tab === "cart" && <Cart products={products} cart={cart} path={path} />}
      {tab === "history" && <Card>
        {!history.length && <Empty icon={Store} title="No past orders here" />}
        {history.map(o => <Link href={`/p2p/order/${o.id}`} key={o.id} className="flex flex-wrap items-center gap-3 border-b border-[var(--border)] p-4 last:border-0 hover:bg-[var(--hover)]">
          <div className="min-w-[150px] flex-1"><div className="font-semibold">{o.product} × {o.qty}</div>
            <div className="text-sm text-[var(--muted)]">{o.ref} · {new Date(o.createdAt).toLocaleDateString("en-IN")}</div></div>
          <Pill tone={STATUS[o.status].tone}>{STATUS[o.status].label}</Pill><strong>{inr(o.amount)}</strong><ChevronRight size={16} />
        </Link>)}
      </Card>}
      {tab === "support" && <Card className="space-y-3 p-5">
        <h2 className="text-lg font-semibold">How can we help?</h2>
        {chat && <Link href={chat} className={primary}><MessageCircle size={17} />{mode === "shopping" ? "Shop menu" : "Ask the seller about a product"}</Link>}
        <p className="text-sm text-[var(--muted)]">For payment or delivery issues, open the order and use its chat. If the issue continues, use the appeal option on eligible orders.</p>
        <Link className={link} href={path + "?tab=history"}>Order history →</Link>
      </Card>}
    </div>
  );
}

function Product({ ad, own, cart }: { ad: P2PAd; own: boolean; cart: CartItem[] }) {
  const { setCartItem } = useP2P();
  const [planId, select] = useState(() => firstPlanId(ad));
  const [err, error] = useState("");
  const [busy, setBusy] = useState(false);
  const { available, price, min } = offer(ad, planId);
  const saved = cart.some(row => row.adId === ad.id && row.planId === planId);
  const add = async () => {
    setBusy(true);
    const result = await setCartItem(ad.id, planId, min);
    error(result.ok ? "" : result.error);
    setBusy(false);
  };
  return <Card className="flex min-w-0 flex-col gap-4 p-4">
    <div className="flex gap-4">
      <ListingImage ad={ad} size={80} />
      <div className="min-w-0 flex-1 space-y-1">
        <div className="text-xs font-semibold wrap-anywhere text-[var(--accent-strong)]">{ad.category || "Other"}</div>
        <h2 className="text-lg font-semibold wrap-anywhere">{ad.product}</h2>
        <div className="flex flex-wrap gap-2">
          <Pill tone={ad.availableQty ? "green" : "red"}>{ad.availableQty ? ad.availableQty + " left" : "Sold out"}</Pill>
          {ad.autoDelivery && <InstantBadge />}
        </div>
      </div>
    </div>
    {!!ad.plans?.length && <div className="space-y-2">
      <p className="text-sm font-semibold">Choose a plan</p>
      {ad.plans.map(p => {
        const disabled = !offer(ad, p.id).available;
        const selected = !disabled && p.id === planId;
        return <button key={p.id} disabled={disabled} aria-pressed={selected} onClick={() => { select(p.id); error(""); }}
          className={`flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left text-sm ${disabled ? "border-[var(--border)] text-[var(--muted)]" : selected ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold" : "border-[var(--border)] hover:bg-[var(--hover)]"}`}>
          <span className="flex items-center gap-2 wrap-anywhere">
            {selected ? <CircleDot size={17} className="shrink-0 text-[var(--accent-strong)]" /> : <Circle size={17} className="shrink-0 text-[var(--muted)]" />}
            {p.label}
          </span>
          <span className="flex max-w-[55%] flex-wrap items-center justify-end gap-1.5 font-semibold wrap-anywhere">
            {inr(p.price)}
            {disabled && <Pill tone="red">{p.soldOut || !ad.availableQty ? "Sold out" : "Unavailable"}</Pill>}
          </span>
        </button>;
      })}
    </div>}
    <div className="mt-auto flex flex-wrap items-center gap-3 border-t border-[var(--border)] pt-3">
      <div className="mr-auto max-sm:w-full"><strong className="text-xl">{inr(price)}</strong> <span className="text-xs text-[var(--muted)]">{ad.unit ?? "/ unit"}{min > 1 && ` · Min ${min}`}</span></div>
      {!own && available && <div className="flex flex-wrap items-center justify-end gap-2 max-sm:w-full max-sm:*:flex-1 max-sm:*:justify-center">
        {saved ? <Link className={link} href={`/p2p/merchant/${ad.merchantId}?tab=cart`}>View cart</Link> :
          <Button variant="outline" disabled={busy} onClick={add}><ShoppingCart size={16} />{min > 1 ? `Add ${min} to cart` : "Add to cart"}</Button>}
        <Link className={primary} href={`/p2p/trade/${ad.id}?plan=${encodeURIComponent(planId)}`}>Buy now</Link>
      </div>}
      {!available && ad.availableQty > 0 && <Pill tone="amber">Unavailable</Pill>}
    </div>
    {err && <p role="alert" className="text-sm text-[var(--danger)]">{err}</p>}
  </Card>;
}

function Cart({ cart, products, path }: { cart: CartItem[]; products: P2PAd[]; path: string }) {
  const { setCartItem } = useP2P();
  const [busy, setBusy] = useState(false);
  const [err, error] = useState("");
  const change = async (item: CartItem, qty: number) => {
    setBusy(true);
    const r = await setCartItem(item.adId, item.planId, qty);
    error(r.ok ? "" : r.error);
    setBusy(false);
  };
  const rows = cart.map(item => ({ ...cartLine(products, item), item }));
  if (!rows.length) return <Card className="text-center"><Empty icon={ShoppingCart} title="Your cart is empty" /><Link className={link + " mb-5"} href={path}>Browse catalog →</Link></Card>;
  return <Card className="space-y-4 p-5">
    <p className="text-sm text-[var(--muted)]">Check out each item separately. Stock is held when you create an order.</p>
    {rows.map(({ ad, item, title, amount, valid, option }) => (
      <div key={item.adId + ":" + item.planId} className="flex flex-wrap items-center gap-3 border-b border-[var(--border)] pb-4">
        {ad && <ListingImage ad={ad} size={48} previewOnly />}
        <div className="min-w-[120px] flex-1 wrap-anywhere"><strong>{title}</strong><div className="text-sm text-[var(--muted)]">{valid ? inr(option!.price) + " each" : "Unavailable at this quantity"}</div></div>
        <Button variant="ghost" disabled={busy} aria-label={"Remove " + title} onClick={() => change(item, 0)}><Trash2 size={16} /></Button>
        <div className="flex items-center gap-3 tabular-nums">
          <Button variant="outline" disabled={busy || !option?.available || item.qty <= option.min} aria-label={"Decrease " + title} onClick={() => change(item, Math.min(item.qty - 1, option!.max))}><Minus size={15} /></Button>
          {item.qty}
          <Button variant="outline" disabled={busy || !option?.available || item.qty >= option.max} aria-label={"Increase " + title} onClick={() => change(item, item.qty + 1)}><Plus size={15} /></Button>
        </div>
        {valid && <strong>{inr(amount)}</strong>}
        {valid && !busy && <Link className={primary} href={`/p2p/trade/${item.adId}?cart=1&plan=${encodeURIComponent(item.planId)}`}>Checkout</Link>}
      </div>
    ))}
    {err && <p role="alert" className="text-sm text-[var(--danger)]">{err}</p>}
    <div className="flex items-center justify-between"><Link className={link} href={path}>Continue shopping</Link><strong>Subtotal {inr(rows.reduce((total, r) => total + r.amount, 0))}</strong></div>
  </Card>;
}
