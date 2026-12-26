"use client";

/**
 * P2P market client — data comes from the backend (GET /api/p2p) and every action is POST /api/actions { type: "p2p.*" }.
 * All rules (stock holds, who may pay / release / cancel, who may sell) are enforced on the server;
 * the checks here only give quick feedback.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { P2PSkeleton } from "@/components/Skeleton";
import { cancellationDay, pauseMessage } from "@/mobile/src/shared/p2pCancellation";
import type { ExtensionHours } from "@/mobile/src/shared/p2pPaymentTime";
import { HOME, useStore } from "@/lib/client/store";
import { quietly, track } from "@/lib/client/busy";
import type { Merchant, P2PAd, P2POrder, P2PState, PayTo, PaymentMethod } from "./types";

export { inr } from "@/mobile/src/shared/p2pMoney";
export const pct = (n: number) => `${n.toFixed(2)}%`;
export { paymentCountdown } from "@/mobile/src/shared/p2pPaymentTime";

export type Result = { ok: true; id?: string } | { ok: false; error: string };

/** Customer and reseller accounts need individual P2P approval. */
export const canSellAs = (m: Merchant) => m.verification === "verified";
export const SELL_BLOCKED = "Selling unlocks after verification is complete.";

/** "97.60%", or "—" while there is nothing to measure yet (new members). */
export const completionText = (m: Merchant) => (m.trades + m.cancelled ? pct((m.trades / (m.trades + m.cancelled)) * 100) : "—");
export const positiveText = (m: Merchant) => (m.ratingsTotal ? pct((m.ratingsPos / m.ratingsTotal) * 100) : "—");

/** Sell ads only: ask the buyer for an email, and automatic delivery (a link and/or a file: a new File to upload, or the id of the one already set). */
export type AdOptions = { images?: string[]; askEmail: boolean; delivery: "manual" | "auto"; deliveryLink?: string; deliveryFile?: File | string };
export type NewAd = Pick<P2PAd, "side" | "product" | "price" | "totalQty" | "minAmount" | "maxAmount" | "payments" | "payWindowMin" | "terms" | "category"> & Partial<AdOptions> & { plans?: { label: string; price: number; soldOut?: boolean }[] };

/** A rough shape check — the server has the final say. */
export const isEmail = (v: string) => v.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

type Ctx = {
  s: P2PState;
  refresh: () => Promise<void>;
  now: number;
  me: Merchant;
  merchant: (id: string) => Merchant | undefined;
  ad: (id: string) => P2PAd | undefined;
  order: (id: string) => P2POrder | undefined;
  myRole: (o: P2POrder) => "buyer" | "seller" | null;
  canSell: boolean;
  isCustomer: boolean;
  isTeam: boolean;
  isAdmin: boolean;
  placeOrder: (adId: string, qty: number, method: PaymentMethod, email?: string, planId?: string, fromCart?: boolean) => Promise<Result>;
  setCartItem: (adId: string, planId: string, qty: number) => Promise<Result>;
  extendPayment: (orderId: string, hours: ExtensionHours) => Promise<Result>;
  markPaid: (orderId: string, proof?: File) => Promise<Result>;
  release: (orderId: string) => Promise<Result>;
  cancel: (order: P2POrder) => Promise<Result>;
  appeal: (orderId: string, reason: string) => Promise<Result>;
  rate: (orderId: string, positive: boolean) => Promise<Result>;
  /** a chat message (instant send, lib/client/outbox): resolves once the order on screen has it, throws the reason if it didn't go */
  send: (orderId: string, text: string, attachments?: string[]) => Promise<void>;
  createAd: (a: NewAd) => Promise<Result>;
  simulateFace: (scenario: "live" | "photo" | "reset") => Promise<Result>;
  cameraCheck: (payload: Record<string, string>) => Promise<Result>;
  toggleShop: (enabled: boolean) => Promise<Result>;
  toggleAd: (adId: string) => Promise<Result>;
  adOptions: (adId: string, o: AdOptions) => Promise<Result>; // replaces both options of your ad
  setPayTo: (p: PayTo) => Promise<Result>;
  resolveAppeal: (orderId: string, outcome: "release" | "cancel", note: string) => Promise<Result>; // team only
};

const P2PCtx = createContext<Ctx | null>(null);

export function P2PProvider({ children }: { children: React.ReactNode }) {
  const { state, upload } = useStore();
  const [s, setS] = useState<P2PState | null>(null);
  const [pausedUntil, setPausedUntil] = useState<number | "admin">(0);
  const [loadError, setLoadError] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const busy = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/p2p", { cache: "no-store" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.code === "p2p_paused" || data.code === "p2p_suspended") {
          setS(null);
          setPausedUntil(data.code === "p2p_suspended" ? "admin" : data.blockedUntil);
        }
        setLoadError(data.error ?? `Could not load the market (${res.status})`);
        return;
      }
      setPausedUntil(0);
      setS(data as P2PState);
      setLoadError("");
    } catch {
      setLoadError("Can't reach the server");
    }
  }, []);

  // reload whenever anything changes on the server (the app store follows Socket.IO "changed" pushes)
  const isAdmin = state?.scope === "team" && state.me.role === "admin";
  const appVersion = state ? (state.scope === "team" ? state.db.version : state.version) : 0;
  const day = cancellationDay(now);
  useEffect(() => { refresh(); }, [refresh, appVersion, day]);

  // clock for the payment timers
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  // when a payment timer runs out, the server cancels the order within ~30 s — pick that up
  useEffect(() => {
    if (!s) return;
    const due = s.orders.some((o) => o.status === "pending_payment" && o.expiresAt <= now);
    if (due && Math.floor(now / 1000) % 10 === 0) refresh();
  }, [now, s, refresh]);

  const run = useCallback(async (type: string, payload: Record<string, unknown>): Promise<Result> => {
    if (busy.current) return { ok: false, error: "Please wait…" };
    busy.current = true;
    try {
      return await track(async (): Promise<Result> => {
      const res = await fetch("/api/actions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type, payload }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, error: data.error ?? "Something went wrong" };
      await refresh(); // the loader (BusyBar) stays on until the order on screen has the new step
      return { ok: true, id: typeof data.result === "string" ? data.result : undefined };
      });
    } catch {
      return { ok: false, error: "Can't reach the server" };
    } finally {
      busy.current = false;
    }
  }, [refresh]);

  // chat messages skip run(): typing a message must not wait for (or hold up) paying / releasing, and the bubble with
  // its clock is the feedback, so no loader bar either
  const sendMessage = useCallback(async (id: string, text: string, attachments?: string[]) => {
    let res: Response;
    try {
      res = await quietly(() => fetch("/api/actions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "p2p.message", payload: { id, text, attachments } }) }));
    } catch {
      throw new Error("No connection to the server");
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? "Something went wrong");
    void refresh(); // ✓ now; brings the server's copy in place of the bubble (if the reload fails, the message still went)
  }, [refresh]);

  // a picked delivery file is uploaded first; the action gets its id
  const withFile = useCallback(async <T extends Partial<AdOptions>>(a: T): Promise<{ ok: true; v: Omit<T, "deliveryFile"> & { deliveryFile?: string } } | { ok: false; error: string }> => {
    if (!(a.deliveryFile instanceof File)) return { ok: true, v: { ...a, deliveryFile: a.deliveryFile as string | undefined } };
    try { return { ok: true, v: { ...a, deliveryFile: (await upload(a.deliveryFile)).id } }; } catch (e) { return { ok: false, error: (e as Error).message || "Upload failed" }; }
  }, [upload]);

  const value = useMemo<Ctx | null>(() => {
    if (!s) return null;
    const merchant = (id: string) => s.merchants.find((m) => m.id === id);
    const me = merchant(s.meId);
    if (!me) return null;
    return {
      s, now, me, merchant, refresh,
      ad: (id) => s.ads.find((a) => a.id === id),
      order: (id) => s.orders.find((o) => o.id === id) ?? s.appeals.find((o) => o.id === id),
      myRole: (o) => (o.buyerId === s.meId ? "buyer" : o.sellerId === s.meId ? "seller" : null),
      canSell: canSellAs(me),
      isCustomer: me.kind === "customer",
      isTeam: me.kind === "team",
      isAdmin,
      placeOrder: (adId, qty, method, email, planId, fromCart) => run("p2p.order", { adId, qty, paymentMethod: method, email, planId, fromCart }),
      setCartItem: (adId, planId, qty) => run("p2p.cart.set", { adId, planId, qty }),
      markPaid: async (id, file) => {
        let proof: string | undefined;
        if (file) {
          try { proof = (await upload(file)).id; } catch (e) { return { ok: false, error: (e as Error).message || "Upload failed" }; }
        }
        return run("p2p.paid", { id, proof });
      },
      extendPayment: (id, hours) => run("p2p.extendPayment", { id, hours }),
      release: (id) => run("p2p.release", { id }),
      cancel: (order) => run("p2p.cancel", { id: order.id, confirmed: true, expectedStatus: order.status }),
      appeal: (id, reason) => run("p2p.appeal", { id, reason }),
      rate: (id, positive) => run("p2p.rate", { id, positive }),
      send: sendMessage,
      createAd: async (a) => { const r = await withFile(a); return r.ok ? run("p2p.ad.create", r.v) : r; },
      toggleShop: enabled => run("p2p.shop.toggle", { enabled }),
      toggleAd: (id) => run("p2p.ad.toggle", { id }),
      simulateFace: (scenario) => run("p2p.face.simulate", { scenario }),
      cameraCheck: (payload) => run("p2p.face.camera", payload),
      adOptions: async (id, o) => { const r = await withFile(o); return r.ok ? run("p2p.ad.options", { id, ...r.v }) : r; },
      setPayTo: (p) => run("p2p.payTo", p),
      resolveAppeal: (id, outcome, note) => run("p2p.resolveAppeal", { id, outcome, note }),
    };
  }, [s, now, isAdmin, run, sendMessage, upload, withFile]);

  useEffect(() => {
    if (!pausedUntil || pausedUntil === "admin") return;
    const timer = setTimeout(refresh, Math.max(1000, pausedUntil - Date.now() + 500));
    return () => clearTimeout(timer);
  }, [pausedUntil, refresh]);

  if (pausedUntil) return (
    <div role="status" className="mx-auto flex min-h-[50vh] max-w-md flex-col items-center justify-center gap-3 px-6 text-center">
      <h1 className="text-xl font-semibold">{pausedUntil === "admin" ? "P2P access suspended" : "P2P access paused"}</h1>
      <p className="text-sm text-[var(--muted)]">{pauseMessage(pausedUntil)}</p>
      <Link href={state ? HOME[state.scope] : "/"} replace
        className="inline-flex min-h-11 items-center justify-center rounded-xl bg-[var(--primary)] px-6 text-[15px] font-semibold text-[var(--on-primary)] transition hover:brightness-90">
        Go to home
      </Link>
    </div>
  );
  if (!value) {
    // still on the way: the market's shape; a failed load keeps its message + Try again
    if (!loadError) return <P2PSkeleton />;
    return (
      <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3 text-[14px] text-[var(--muted)]">
        <p>{loadError}</p><button onClick={refresh} className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5 font-medium text-[var(--text)] hover:bg-[var(--hover)]">Try again</button>
      </div>
    );
  }
  return <P2PCtx.Provider value={value}>{children}</P2PCtx.Provider>;
}

export function useP2P() {
  const c = useContext(P2PCtx);
  if (!c) throw new Error("P2PProvider missing");
  return c;
}

export const STATUS: Record<P2POrder["status"], { label: string; tone: "amber" | "blue" | "green" | "gray" | "red" }> = {
  pending_payment: { label: "Waiting for payment", tone: "amber" },
  paid: { label: "Buyer marked paid", tone: "blue" },
  completed: { label: "Completed", tone: "green" },
  cancelled: { label: "Cancelled", tone: "gray" },
  appeal: { label: "In appeal", tone: "red" },
};
