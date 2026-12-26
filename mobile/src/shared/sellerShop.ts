import type { Merchant, P2PAd, P2PState } from "../lib/p2p-types";

export const shopTabs = [
  { id: "catalog", label: "Catalog", hint: "Browse products" },
  { id: "cart", label: "Cart", hint: "View saved items" },
  { id: "support", label: "Support", hint: "Get help" },
  { id: "history", label: "Order history", hint: "See past orders" },
] as const;
export type ShopTab = (typeof shopTabs)[number]["id"];
export type CartItem = P2PState["cart"][number];

/** Keep carts reachable from the market, even if a seller unpublishes the last item. */
export function savedShops(s: P2PState) {
  const counts = new Map<string, number>();
  for (const row of s.cart ?? []) counts.set(row.sellerId, (counts.get(row.sellerId) ?? 0) + 1);
  return Array.from(counts, ([id, count]) => ({
    id, count, name: s.merchants.find(m => m.id === id)?.name ?? "Unavailable shop",
  }));
}

export function shopView(s: P2PState, sellerId: string, requested?: string) {
  const own = sellerId === s.meId;
  const tabs = shopTabs.filter(t => !own || t.id === "catalog");
  const tab = tabs.find(t => t.id === requested)?.id ?? "catalog";
  const live = s.ads.filter(a => a.merchantId === sellerId && a.online && !a.pendingReason);
  const products = live.filter(a => a.side === "sell");
  const buying = live.filter(a => a.side === "buy");
  const categories = Array.from(new Set(products.map(a => a.category || "Other"))).sort();
  const cart = (s.cart ?? []).filter(row => row.sellerId === sellerId);
  const history = s.orders.filter(o => o.sellerId === sellerId && o.buyerId === s.meId &&
    (o.status === "completed" || o.status === "cancelled"));
  return { own, tab, tabs, products, buying, categories, cart, history };
}

export function filterCatalog(products: P2PAd[], category: string, query: string) {
  const term = query.trim().toLowerCase();
  return products.filter(a => (!category || (a.category || "Other") === category) &&
    (!term || [a.product, a.category, ...(a.plans ?? []).map(p => p.label)].some(x => x?.toLowerCase().includes(term))));
}

// Same peer roles as personal chat. Everyone can still use their order chat.
export function canMessageSeller(me: Merchant, seller: Merchant) {
  return me.id !== seller.id && (me.kind === "customer" || seller.kind === "customer" ||
    (me.kind === "team" && seller.kind === "team"));
}

// Shopping never grants a new personal chat permission. Existing contacts
// keep their usual conversation even when a seller switches the menu off.
export function shopChatMode(me: Merchant, seller: Merchant) {
  if (me.id === seller.id) return null;
  if (canMessageSeller(me, seller)) return "personal";
  return seller.shopBot === true ? "shopping" : null;
}
