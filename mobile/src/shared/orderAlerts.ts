/** One alert per order, even if a push, a socket delivery and navigation race. */
export type OrderAlert = {
  id: string;
  ref: string;
  product: string;
  qty: number;
  amount: number;
  buyerName: string;
  side?: "sell" | "buy";
  paymentMethod: string;
  expiresAt: number;
  at: number;
};

export function openOrderId(path: string) {
  return /^(?:\/m)?\/p2p\/order\/([^/]+)\/?$/.exec(path)?.[1];
}

/** Start once when the banner appears. Further orders must not extend the ring. */
export function startOrderAlertTimeout(stop: () => void) {
  const timer = setTimeout(stop, 30_000);
  return () => clearTimeout(timer);
}

export function orderNotice(o: OrderAlert) {
  const amount = "₹" + o.amount.toLocaleString("en-IN", { maximumFractionDigits: 2 });
  const action = o.side === "buy" ? "wants to sell you" : "ordered";
  return {
    title: `New order · ${o.ref}`,
    body: `${o.buyerName} ${action} ${o.qty} × ${o.product} · ${amount}`,
    data: { type: "p2p-order", kind: "new", id: o.id },
  };
}

type Notice = { title?: string; body?: string; data?: { type?: string; id?: string; kind?: string } };
export type CancellationNotice = {
  title: string;
  body: string;
  data: { type: "p2p-order"; id: string; kind: "cancelled" };
};

export function isOrderCancellation(n: Notice): n is CancellationNotice {
  return n?.data?.type === "p2p-order" && n.data.kind === "cancelled" && !!n.data.id
    && typeof n.title === "string" && typeof n.body === "string";
}

type Listener = {
  add: (o: OrderAlert) => void;
  remove: (id: string) => void;
  cancelled?: (n: CancellationNotice) => void;
};

export function createOrderAlerts() {
  const listeners = new Set<Listener>();
  // Only retain IDs. A view can arrive before the order, e.g. on resume from a push.
  const recent = new Map<string, "unread" | "dismissed" | "cancelled">();
  let sendView: ((id: string) => void) | undefined;
  let viewing: string | undefined;

  function claim(id: string) {
    if (!id || recent.has(id)) return false;
    recent.set(id, "unread");
    if (recent.size > 512) recent.delete(recent.keys().next().value!);
    return true;
  }

  function dismiss(id: string) {
    if (!id) return;
    claim(id);
    if (recent.get(id) !== "cancelled") recent.set(id, "dismissed");
    for (const listener of listeners) listener.remove(id);
  }

  return {
    subscribe(add: Listener["add"], remove: Listener["remove"], cancelled?: Listener["cancelled"]) {
      const listener = { add, remove, cancelled };
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    receive(order: OrderAlert) {
      if (!order?.id || order.id === viewing || !claim(order.id)) return;
      if (order.expiresAt && order.expiresAt <= Date.now()) {
        recent.set(order.id, "dismissed");
        return;
      }
      for (const listener of listeners) listener.add(order);
    },
    // Keep a foreground system notification as a fallback if the socket is offline.
    claimPush: claim,
    unread: (id: string) => recent.get(id) === "unread",
    dismiss,
    notice(n: Notice) {
      const d = n?.data;
      if (d?.type !== "p2p-order" || !d.id || ["new", "message", "appeal"].includes(d.kind ?? "")) return;
      if (recent.get(d.id) === "cancelled") return;
      dismiss(d.id);
      // A customer may already have viewed the order. Only a previous cancellation suppresses this alert.
      if (isOrderCancellation(n)) {
        recent.set(d.id, "cancelled");
        for (const listener of listeners) listener.cancelled?.(n);
      }
    },
    view(id: string | undefined) {
      viewing = id;
      if (!id) return;
      dismiss(id);
      sendView?.(id);
    },
    // A notification can open the order before Socket.IO has authenticated.
    connect(send?: (id: string) => void) {
      sendView = send;
      if (viewing) sendView?.(viewing);
    },
  };
}
