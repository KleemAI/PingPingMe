"use client";
import { useCalls } from "./calls/CallProvider";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ShoppingBag, X } from "lucide-react";
import { orderAlerts } from "@/lib/client/orderAlerts";
import { openOrderId, orderNotice, startOrderAlertTimeout, type OrderAlert } from "@/mobile/src/shared/orderAlerts";
import { HAS_SOCKET, useStore } from "@/lib/client/store";
import type { P2PState } from "@/lib/p2p/types";

export function NewOrderAlert() {
  const router = useRouter();
  const [queue, setQueue] = useState<OrderAlert[]>([]);
  const openId = openOrderId(usePathname());
  const [notifications] = useState(() => new Map<string, Notification>());
  const close = useCallback((id: string) => {
    notifications.get(id)?.close();
    notifications.delete(id);
    setQueue(q => q.some(x => x.id === id) ? q.filter(x => x.id !== id) : q);
  }, [notifications]);
  const current = queue[0];
  const { state } = useStore();
  const seen = useRef<Set<string> | null>(null);

  // Without a live socket the "p2p_order" event never comes, so check for new unpaid orders on my ads
  // every 8 s (30 s while the tab is in the background). Orders already open when the page loads don't ring.
  const signedIn = !!state;
  useEffect(() => {
    if (HAS_SOCKET || !signedIn) return;
    let live = true;
    const check = () => fetch("/api/p2p", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<P2PState>) : null))
      .then((s) => {
        if (!live || !s?.orders) return;
        const mine = new Set(s.ads.filter((a) => a.merchantId === s.meId).map((a) => a.id));
        const open = s.orders.filter((o) => o.status === "pending_payment" && mine.has(o.adId));
        if (!seen.current) { seen.current = new Set(open.map((o) => o.id)); return; } // first look: nothing is new
        for (const o of open) {
          if (seen.current.has(o.id)) continue;
          seen.current.add(o.id);
          const by = s.merchants.find((m) => m.id === (o.buyerId === s.meId ? o.sellerId : o.buyerId));
          orderAlerts.receive({ id: o.id, ref: o.ref, product: o.product, qty: o.qty, amount: o.amount, buyerName: by?.name ?? "Someone", paymentMethod: o.paymentMethod, expiresAt: o.expiresAt, at: o.createdAt });
        }
      })
      .catch(() => {});
    check();
    let tick = 0;
    const id = setInterval(() => { tick++; if (!document.hidden || tick % 4 === 0) check(); }, 8000);
    return () => { live = false; clearInterval(id); };
  }, [signedIn]);

  // Ask for browser notifications once, after a real click (browsers ignore it otherwise).
  useEffect(() => {
    if (typeof Notification === "undefined" || Notification.permission !== "default") return;
    const ask = () => {
      window.removeEventListener("pointerdown", ask);
      Notification.requestPermission().catch(() => {});
    };
    window.addEventListener("pointerdown", ask);
    return () => window.removeEventListener("pointerdown", ask);
  }, []);

  useEffect(() => orderAlerts.subscribe((o) => {
    setQueue(q => [o, ...q]);
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      try {
        const { title, body } = orderNotice(o);
        const n = new Notification(title, { body, tag: `p2p-order-${o.id}`, silent: true });
        notifications.set(o.id, n);
        n.onclose = () => notifications.delete(o.id);
        n.onclick = () => {
          close(o.id);
          window.focus();
          router.push(`/p2p/order/${o.id}`);
        };
      } catch { /* some browsers only allow notifications from a service worker */ }
    }
  }, close), [router, close, notifications]);

  useEffect(() => {
    orderAlerts.view(openId);
    return () => orderAlerts.view(undefined);
  }, [openId]);
  useEffect(() => () => {
    notifications.forEach(n => n.close());
    notifications.clear();
  }, [notifications]);

  // Ring while any order is waiting; stop when the queue is empty.
  const showing = !!current && current.id !== openId;
  const ringing = useCalls().phase === "idle" && showing;
  useEffect(() => {
    if (!ringing) return;
    const a = new Audio("/sounds/new-order.wav");
    a.loop = true;
    a.play().catch(() => {}); // autoplay may be blocked until the user clicks the page
    return () => { a.pause(); a.src = ""; };
  }, [ringing]);

  // Keep the notification available if the seller misses the banner.
  useEffect(() => {
    if (showing) return startOrderAlertTimeout(() => setQueue([]));
  }, [showing]);

  if (!showing) return null;
  const { title, body } = orderNotice(current);
  const view = () => {
    close(current.id);
    router.push(`/p2p/order/${current.id}`);
  };

  return (
    <div role="status" aria-label="New order"
      className="animate-pop fixed top-3 right-3 z-[215] flex w-[min(92vw,380px)] items-center gap-3 rounded-[18px] border border-[var(--border-strong)] bg-[var(--panel-solid)] p-3 shadow-2xl">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--accent)]/12 text-[var(--accent-strong)]">
        <ShoppingBag size={21} />
      </span>
      <button type="button" className="min-w-0 flex-1 text-left" onClick={view}>
        <span className="block truncate text-[14px] font-semibold">{title}</span>
        <span className="mt-0.5 line-clamp-2 text-[13px] text-[var(--muted)]">{body}</span>
        <span className="mt-1 block text-[13px] font-semibold text-[var(--accent-strong)]">
          View order{queue.length > 1 ? ` · +${queue.length - 1} more` : ""}
        </span>
      </button>
      <button type="button" aria-label="Later" title="Later" className="rounded-full p-2 text-[var(--muted)] hover:bg-[var(--hover)]" onClick={() => setQueue([])}>
        <X size={18} />
      </button>
    </div>
  );
}
