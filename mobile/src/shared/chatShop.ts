import { useEffect, useMemo, useRef, useState } from "react";
import type { Attachment, Message, ShopChoice } from "../lib/types";
import { inr, subtotal } from "./p2pMoney";

type Act = (type: string, payload: Record<string, unknown>, ok: undefined, opts: { quiet: boolean; silent: boolean }) => Promise<unknown>;
type Action = "product" | "catalog" | "cart" | "choose" | "quantity" | "save" | "confirm" | "cancel" | "back";
type Draft = { key: string; qty?: number; email?: string; error?: string };
type Link = "history" | "support" | "cart";
export type ShopBubble = Pick<Message, "id" | "direction" | "shopCard" | "text" | "createdAt"> & { attachments?: Attachment[] };
type ShopReply = Omit<ShopBubble, "direction">;

// Only taps on shopping controls enter checkout. Personal messages, even
// greetings, product names and numbers, always use the normal composer.
export function useChatShop(sellerId: string | undefined, messages: ShopBubble[], act: Act,
  open: (tab: Link) => void, onReply?: (reply: ShopReply) => void) {
  const [draft, setDraft] = useState<Draft>({ key: "" });
  const [sending, setSending] = useState<{ id: string; action: Action }>();
  const [collapsed, setCollapsed] = useState<string>();
  const [started, setStarted] = useState<string>();
  const [keyboardVisible, setKeyboardVisible] = useState(false);
  const expanded = !!sellerId && collapsed !== sellerId && !keyboardVisible;
  const pending = useRef(false);
  const last = messages.findLast(m => m.direction === "out" && m.shopCard && m.shopCard.kind !== "released");
  const card = last?.shopCard;
  const key = sellerId + "/" + last?.id;
  const values: Draft = draft.key === key ? draft : { key };
  const qty = values.qty ?? card?.item?.qty ?? card?.min ?? 1;
  const email = values.email ?? "";
  const pendingAction = sending?.id === sellerId ? sending?.action : undefined;
  const busy = !!pendingAction;
  const active = !!sellerId && !!card && card.kind !== "order" && card.kind !== "cancelled";
  const emailValid = !card?.needsEmail || (email.trim().length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()));

  async function send(action: Action, index?: number, adId?: string) {
    if (!sellerId || pending.current || (action === "confirm" && !emailValid)) return;
    pending.current = true;
    setSending({ id: sellerId, action });
    setDraft({ ...values, error: undefined });
    try {
      const result = await act("p2p.shop.turn", {
        sellerId, action, adId, previousId: last?.id, index, shoppingOnly: !!onReply,
        qty: action === "quantity" || action === "save" ? qty : undefined,
        email: action === "confirm" && card?.needsEmail ? email.trim() : undefined,
      }, undefined, { quiet: true, silent: true });
      if (onReply) {
        const reply = (result as { shopMessage?: ShopReply })?.shopMessage;
        if (!reply?.shopCard) throw new Error("Reopen the shop to continue.");
        onReply(reply);
      }
      setStarted(sellerId);
      setDraft({ key: "" });
    } catch (e) {
      setDraft({ ...values, error: e instanceof Error ? e.message : "Could not load the shop. Try again." });
    } finally {
      pending.current = false;
      setSending(undefined);
    }
  }
  function choose(option: ShopChoice, index: number) {
    if (!active || option.disabled || busy) return;
    if (option.action === "history" || option.action === "support") return open(option.action);
    void send("choose", index);
  }
  return {
    expanded, setKeyboardVisible,
    toggle: () => { setKeyboardVisible(false); setCollapsed(expanded ? sellerId : undefined); },
    close: () => setCollapsed(sellerId),
    preview: expanded && !active && started !== sellerId,
    sellerId, activeId: active ? last?.id : undefined, busy, pendingAction, send, choose, open,
    qty, email, emailValid, error: values.error,
    total: card?.item ? inr(subtotal(card.item.price, qty)) : "",
    setEmail: (value: string) => setDraft({ ...values, email: value }),
    setQty: (n: number) => setDraft({ key, qty: Math.max(card?.min ?? 1, Math.min(card?.max ?? 1, n)) }),
  };
}
export type ChatShop = ReturnType<typeof useChatShop>;

// Keep the compact price and availability lines consistent on mobile and web.
// Older shop cards may only include a name.
export function productLines(choice: ShopChoice) {
  if (choice.disabled) return { price: "Sold out", stock: "" };
  const [price, stock] = (choice.detail ?? "").split(" · ");
  return { price, stock };
}

type CatalogRequest = (path: string, options: RequestInit) => Promise<Response>;

// Load only the seller's public product buttons, once per open conversation.
// Reusing the menu never posts a greeting or a checkout message.
export function useShopPreview(menu: ChatShop, request: CatalogRequest, base: string) {
  const [result, setResult] = useState<{ id: string; items: ShopChoice[] }>();
  const id = menu.sellerId;
  const load = menu.preview && !!id && result?.id !== id;
  useEffect(() => {
    if (!id || !load) return;
    const abort = new AbortController();
    request(base + "/p2p/catalog/" + encodeURIComponent(id), { signal: abort.signal })
      .then(r => r.ok ? r.json() : [])
      .then(items => { if (!abort.signal.aborted) setResult({ id, items: Array.isArray(items) ? items : [] }); })
      .catch(() => { if (!abort.signal.aborted) setResult({ id, items: [] }); });
    return () => abort.abort();
  }, [id, load, request, base]);
  if (!menu.preview) return null;
  return result?.id === id ? result?.items : undefined;
}

// Public shop conversations are separate from personal messages. The buyer's
// selections are local to the open chat, only the final receipt is shared.
export type ShopThread = {
  buyerId: string; sellerId: string; asSeller: boolean; name: string; messages: ShopBubble[];
};

export function useStandaloneShop(sellerId: string, buyerId: string, act: Act, open: (tab: Link) => void, thread?: ShopThread) {
  const [steps, setSteps] = useState<ShopBubble[]>([]);
  const messages = useMemo(() => {
    const all = new Map(steps.map(m => [m.id, m]));
    for (const m of thread?.messages ?? []) all.set(m.id, m);
    return [...all.values()].sort((a, b) => a.createdAt - b.createdAt);
  }, [steps, thread]);
  const menu = useChatShop(thread?.asSeller ? undefined : sellerId, messages, act, open, reply => {
    setSteps(old => old.at(-1)?.id === reply.id ? old : [...old, { ...reply, direction: "out" }]);
  });
  async function sendMessage(_mode: string, text: string, attachments: Attachment[]) {
    await act("p2p.shop.message", {
      sellerId, buyerId, text, attachments: attachments.map(a => a.id),
    }, undefined, { quiet: true, silent: false });
  }
  const chatMessages = useMemo<Message[]>(() => messages.map(m => ({
    ...m, attachments: m.attachments ?? [], audience: "customer", authorName: m.direction === "out" ? "You" : thread?.name ?? "",
  })), [messages, thread?.name]);
  return { menu, messages: chatMessages, sendMessage };
}
