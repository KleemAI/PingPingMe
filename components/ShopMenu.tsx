"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { CheckCircle2, ChevronRight, Headphones, History, Loader2, Menu, Minus, Plus, ShoppingBag, ShoppingCart, Store } from "lucide-react";
import { shopTabs } from "@/mobile/src/shared/sellerShop";
import type { ShopChoice } from "@/lib/types";
import { productLines, useShopPreview, type ChatShop, type ShopBubble } from "@/mobile/src/shared/chatShop";

const button = "inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-sm font-semibold hover:brightness-95 disabled:opacity-50";
const secondary = button + " bg-[var(--accent-soft)] text-[var(--accent-strong)]";
const primary = button + " bg-[var(--primary)] text-[var(--on-primary)]";
const quiet = button + " text-[var(--muted)] hover:bg-[var(--hover)]";

export function MenuButton({ menu, onPress }: { menu: ChatShop; onPress?: () => void }) {
  return <button type="button" aria-expanded={menu.expanded} onClick={() => { onPress?.(); menu.toggle(); }}
    className="my-1 flex min-h-9 shrink-0 items-center gap-1 rounded-full bg-[#1671dc] px-3 text-sm font-bold text-white hover:bg-[#0876bc]">
    <Menu size={19}/>Menu
  </button>;
}

const shortcuts = {
  catalog: { Icon: Store, tint: "bg-sky-100 text-sky-700 dark:bg-sky-400/15 dark:text-sky-300" },
  cart: { Icon: ShoppingCart, tint: "bg-violet-100 text-violet-700 dark:bg-violet-400/15 dark:text-violet-300" },
  support: { Icon: Headphones, tint: "bg-teal-100 text-teal-700 dark:bg-teal-400/15 dark:text-teal-300" },
  history: { Icon: History, tint: "bg-amber-100 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300" },
};

export function ShopMenu({ menu }: { menu: ChatShop }) {
  if (!menu.sellerId || (!menu.expanded && !menu.error)) return null;
  return <div className="shrink-0 bg-[var(--panel-solid)] px-3 pb-3">
    {menu.error && <div role="alert" className="p-1 text-sm text-[var(--danger)]">{menu.error}</div>}
    {menu.expanded && <div className="grid grid-cols-2 gap-2">
      {shopTabs.map(({ id, label }) => {
        const { Icon, tint } = shortcuts[id];
        return <button type="button" key={id} aria-label={label} disabled={menu.busy}
          className="flex min-h-14 items-center gap-2 rounded-2xl border border-[var(--border)] bg-[#f8fafd] px-2.5 py-2 text-left text-sm font-semibold transition hover:border-blue-300 hover:bg-blue-50 sm:gap-3 sm:px-4 dark:bg-[#233242] dark:hover:bg-[#283b50]"
          onClick={() => id === "catalog" || id === "cart" ? menu.send(id) : menu.open(id)}>
          <span className={"grid size-9 shrink-0 place-items-center rounded-xl " + tint}>
            {menu.pendingAction === id ? <Loader2 size={17} className="animate-spin" /> : <Icon size={19} />}
          </span>
          {label}
        </button>;
      })}
    </div>}
  </div>;
}

function Products({ menu, choices, direct = false }: { menu: ChatShop; choices: ShopChoice[]; direct?: boolean }) {
  const visible = direct ? choices.slice(0, 6) : choices;
  return <div className="max-w-2xl space-y-2">
    {direct && <div className="flex min-h-8 items-center gap-2 px-1">
      <ShoppingBag size={18} className="text-[var(--accent-strong)]" />
      <span className="font-semibold">Choose a product</span>
      {visible.length < choices.length && <button type="button" disabled={menu.busy} onClick={() => menu.send("catalog")}
        className="ml-auto flex items-center gap-1 rounded-lg px-1 py-2 text-sm font-semibold text-[var(--accent-strong)] hover:underline">
        View all ({choices.length})<ChevronRight size={15}/>
      </button>}
    </div>}
    <div className="grid grid-cols-3 gap-2 max-[350px]:grid-cols-2">
      {visible.map((p, i) => {
        const { price, stock } = productLines(p);
        return <button key={p.value ?? i} type="button" aria-label={p.label} title={p.detail}
          disabled={menu.busy || p.disabled} onClick={() => direct ? menu.send("product", undefined, p.value) : menu.choose(p, i)}
          className="flex min-h-24 flex-col items-center justify-center gap-1 rounded-2xl border border-[#d8e3f2] bg-white px-2 py-3 text-center text-sm font-semibold break-words shadow-xs transition enabled:hover:border-blue-400 enabled:hover:shadow-md enabled:active:scale-[.98] dark:border-[#34495e] dark:bg-[#1f3042]">
          <span className="max-w-full">{p.label}</span>
          {price && <span className={"text-[13px] font-bold " + (p.disabled ? "text-[var(--danger)]" : "text-[var(--accent-strong)]")}>{price}</span>}
          {stock && <span className="text-xs font-normal text-[var(--muted)]">{stock}</span>}
        </button>;
      })}
    </div>
  </div>;
}

export function ShopPreview({ menu }: { menu: ChatShop }) {
  const items = useShopPreview(menu, fetch, "/api");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current?.parentElement;
    if (el) el.scrollTop = el.scrollHeight;
  }, [items?.length]);
  if (items === null) return null;
  if (!items) return <Loader2 aria-label="Loading products" className="mx-auto my-4 animate-spin text-[var(--accent-strong)]" size={20}/>;
  return items.length ? <div ref={ref} className="mx-3 mt-3">
    <Products choices={items} menu={menu} direct />
  </div> : null;
}

export function ShopMessage({ message, menu }: { message: ShopBubble; menu: ChatShop }) {
  const card = message.shopCard!;
  const current = message.id === menu.activeId;
  const mine = message.direction === "out";
  const receipt = !!card.orderId;
  if (current && card.kind === "catalog" && card.choices?.[0]?.action === "product") {
    return <div className="mx-3 my-2 max-w-2xl space-y-2">
      <div className="w-fit rounded-2xl rounded-bl-sm bg-[var(--panel-solid)] px-4 py-2 font-medium">{message.text}</div>
      <Products choices={card.choices} menu={menu} />
      <button type="button" className={button + " w-full bg-[var(--panel-solid)] text-[var(--danger)]"} disabled={menu.busy} onClick={() => menu.send("cancel")}>Cancel</button>
    </div>;
  }
  return <div className="my-2 space-y-2 px-4 text-[14px]">
    {mine && !!card.reply && <div className="ml-auto w-fit max-w-[86%] break-words rounded-2xl rounded-br-md bg-[var(--bubble-out)] px-3.5 py-2 shadow-sm">{card.reply}</div>}
    <div className="w-fit max-w-[95%] rounded-2xl rounded-bl-md border border-[var(--border)] bg-[var(--panel-solid)] p-3 shadow-sm" style={{ width: current || receipt ? "min(100%, 390px)" : undefined }}>
      <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-[var(--accent-strong)]">
        {receipt ? <CheckCircle2 size={16}/> : <Store size={16}/>}{card.kind === "released" ? "Units released" : receipt ? "Order" : "Shop"}
        <span className="ml-auto pl-3 text-[11px] font-normal text-[var(--muted)]">{new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
      </div>
      <p className="font-semibold">{message.text}</p>
      {card.details && <p className="mt-1 whitespace-pre-line break-words text-[13px] text-[var(--muted)]">{card.details}</p>}
      {current && <div className="mt-3 grid gap-1.5">
        {card.choices?.map((choice, i) => <button key={i} type="button" disabled={choice.disabled || menu.busy}
          className="flex min-h-12 items-center gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--hover)] px-3 py-2 text-left enabled:hover:border-[var(--accent)] disabled:opacity-60"
          onClick={() => menu.choose(choice, i)}>
          {choice.imageId && <img alt="" className="size-10 shrink-0 rounded-lg object-cover" src={"/api/files/" + encodeURIComponent(choice.imageId)} />}
          <span className="min-w-0 flex-1 break-words font-semibold">{choice.label}
            {choice.detail && <span className={"block text-xs font-medium " + (choice.disabled ? "text-[var(--danger)]" : "text-[var(--accent-strong)]")}>{choice.detail}</span>}</span>
          {!choice.disabled && <ChevronRight size={16} className="text-[var(--muted)]"/>}
        </button>)}
        {card.kind === "quantity" && <>
          <div className="flex items-center gap-3">
            <button className={secondary} aria-label="Decrease quantity" disabled={menu.qty <= card.min! || menu.busy} onClick={() => menu.setQty(menu.qty - 1)}><Minus size={16}/></button>
            <strong>{menu.qty}</strong>
            <button className={secondary} aria-label="Increase quantity" disabled={menu.qty >= card.max! || menu.busy} onClick={() => menu.setQty(menu.qty + 1)}><Plus size={16}/></button>
            <strong className="ml-auto text-lg">{menu.total}</strong>
          </div>
          <button className={primary} disabled={menu.busy} onClick={() => menu.send("quantity")}>Continue</button>
          <button className={secondary} disabled={menu.busy} onClick={() => menu.send("save")}>Save quantity to cart</button>
        </>}
        {card.kind === "cart" && <button className={secondary} onClick={() => menu.open("cart")}>Manage cart</button>}
        {card.kind === "review" && <>
          {card.needsEmail && <label className="text-sm">Activation email
            <input type="email" className="mt-1 w-full rounded-lg border border-[var(--border)] bg-[var(--hover)] p-2"
              value={menu.email} disabled={menu.busy} onChange={event => menu.setEmail(event.target.value)} maxLength={254} placeholder="you@example.com" />
            <span className="text-xs text-[var(--muted)]">Shared with the seller when confirmed</span>
          </label>}
          <button className={primary} disabled={menu.busy || !menu.emailValid} onClick={() => menu.send("confirm")}>Confirm order · {menu.total}</button>
        </>}
        <div className="flex justify-between">
          {card.item && <button className={quiet} disabled={menu.busy} onClick={() => menu.send("back")}>Back</button>}
          <button className={quiet + " ml-auto"} disabled={menu.busy} onClick={() => menu.send("cancel")}>Cancel</button>
        </div>
      </div>}
      {card.orderId && <Link href={"/p2p/order/" + card.orderId} className={primary + " mt-3 w-full"}>Open order</Link>}
    </div>
  </div>;
}
