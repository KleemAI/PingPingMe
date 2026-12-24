import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { HOME, useStore } from "./store";
import { useTheme } from "./theme";
import { Button, T } from "@/components/ui";
import { router } from "expo-router";
import { cancellationDay, pauseMessage } from "@/shared/p2pCancellation";
import { ScreenSkeleton } from "@/components/Skeleton";
import type { Merchant, P2PAd, P2POrder, P2PState } from "./p2p-types";
import { track } from "./busy";

/**
 * P2P market on mobile — same backend as the web app: GET /api/v1/p2p for data, POST /actions { type: "p2p.*" } to act.
 * The server enforces every rule (stock holds, who may pay / release / cancel, who may sell).
 */

export { inr } from "../shared/p2pMoney";
export const pct = (n: number) => `${n.toFixed(1)}%`;
export { paymentCountdown } from "../shared/p2pPaymentTime";
export const completionText = (m: Merchant) => (m.trades + m.cancelled ? pct((m.trades / (m.trades + m.cancelled)) * 100) : "—");
export const positiveText = (m: Merchant) => (m.ratingsTotal ? pct((m.ratingsPos / m.ratingsTotal) * 100) : "—");
/** "45 sec", "8 min", "3.2 hours", "3.2 days" — how fast a seller delivers after being paid (or "New seller"). */
export function deliveryText(m?: Merchant) {
  const sec = m?.avgReleaseSec;
  if (!m?.sales || sec === undefined) return "New seller";
  if (sec < 90) return `${Math.max(1, Math.round(sec))} sec`;
  if (sec < 90 * 60) return `${Math.round(sec / 60)} min`;
  if (sec < 36 * 3600) return `${(sec / 3600).toFixed(1).replace(/\.0$/, "")} hours`;
  return `${(sec / 86400).toFixed(1).replace(/\.0$/, "")} days`;
}
/** "👍 96% · 25 ratings" for a product, or "No ratings yet". */
export const productRating = (a: { ratingsPos?: number; ratingsTotal?: number }) =>
  a.ratingsTotal ? `👍 ${Math.round(((a.ratingsPos ?? 0) / a.ratingsTotal) * 100)}% · ${a.ratingsTotal} rating${a.ratingsTotal === 1 ? "" : "s"}` : "No ratings yet";
/** Lowest price of a listing (its cheapest plan that isn't sold out). */
export const fromPrice = (a: { price: number; plans?: { price: number; soldOut?: boolean }[] }) => {
  const open = (a.plans ?? []).filter((x) => !x.soldOut);
  return open.length ? Math.min(...open.map((x) => x.price)) : a.price;
};
export const SELL_BLOCKED = "Selling unlocks after verification is complete.";
export const METHODS = ["UPI", "IMPS", "Bank transfer"] as const;

export const STATUS: Record<P2POrder["status"], { label: string; tone: "amber" | "blue" | "green" | "gray" | "red" }> = {
  pending_payment: { label: "Waiting for payment", tone: "amber" },
  paid: { label: "Buyer marked paid", tone: "blue" },
  completed: { label: "Completed", tone: "green" },
  cancelled: { label: "Cancelled", tone: "gray" },
  appeal: { label: "In appeal", tone: "red" },
};

type Ctx = {
  s: P2PState;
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
  /** Run a p2p.* action (errors are shown as a toast and re-thrown) and reload the market. */
  run: (type: string, payload: Record<string, unknown>, okText?: string) => Promise<unknown>;
  /** Send a chat message for the outbox (instant send): no loader, no toast — the bubble shows how it went. Throws the
   *  reason on failure; resolves once the reloaded order has the message, so its bubble can give way. */
  say: (orderId: string, text: string, attachments: string[]) => Promise<void>;
  reload: () => Promise<void>;
};

const P2PCtx = createContext<Ctx | null>(null);

export function P2PProvider({ children }: { children: React.ReactNode }) {
  const { api, state, act } = useStore();
  const { c } = useTheme();
  const [s, setS] = useState<P2PState | null>(null);
  const [pausedUntil, setPausedUntil] = useState<number | "admin">(0);
  const [err, setErr] = useState("");
  const [now, setNow] = useState(() => Date.now());

  const reload = useCallback(async () => {
    try {
      const res = await api("/api/v1/p2p");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.code === "p2p_paused" || data.code === "p2p_suspended") {
          setS(null);
          setPausedUntil(data.code === "p2p_suspended" ? "admin" : data.blockedUntil);
        }
        setErr(data.error ?? `Could not load the market (${res.status})`);
        return;
      }
      setPausedUntil(0);
      setS(data as P2PState);
      setErr("");
    } catch {
      setErr("No connection to the server");
    }
  }, [api]);

  // reload whenever anything changes on the server (the app store follows Socket.IO "changed" pushes)
  const isAdmin = state?.scope === "team" && state.me.role === "admin";
  const appVersion = state ? (state.scope === "team" ? state.db.version : state.version) : 0;
  const day = cancellationDay(now);
  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => { if (active) return reload(); });
    return () => { active = false; };
  }, [reload, appVersion, day]);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  // an unpaid order past its time is cancelled by the server within ~30 s — pick that up
  const expired = s?.orders.some((o) => o.status === "pending_payment" && o.expiresAt <= now);
  useEffect(() => {
    if (!expired) return;
    const timer = setInterval(reload, 10_000);
    return () => clearInterval(timer);
  }, [expired, reload]);

  // track: the loader (BusyBar) stays on until the order on screen has the new step
  const run = useCallback((type: string, payload: Record<string, unknown>, okText?: string) => track(async () => {
    const r = await act(type, payload, okText);
    await reload();
    return r;
  }), [act, reload]);
  const say = useCallback(async (orderId: string, text: string, attachments: string[]) => {
    await act("p2p.message", { id: orderId, text, attachments }, undefined, { quiet: true, silent: true });
    void reload(); // ✓ now; the server's copy comes with the reload
  }, [act, reload]);

  const value = useMemo<Ctx | null>(() => {
    if (!s) return null;
    const merchant = (id: string) => s.merchants.find((m) => m.id === id);
    const me = merchant(s.meId);
    if (!me) return null;
    return {
      s, now, me, merchant, run, say, reload,
      ad: (id) => s.ads.find((a) => a.id === id),
      order: (id) => s.orders.find((o) => o.id === id) ?? s.appeals.find((o) => o.id === id),
      myRole: (o) => (o.buyerId === s.meId ? "buyer" : o.sellerId === s.meId ? "seller" : null),
      canSell: me.verification === "verified",
      isCustomer: me.kind === "customer",
      isTeam: me.kind === "team",
      isAdmin,
    };
  }, [s, now, isAdmin, run, say, reload]);

  useEffect(() => {
    if (!pausedUntil || pausedUntil === "admin") return;
    const timer = setTimeout(reload, Math.max(1000, pausedUntil - Date.now() + 500));
    return () => clearTimeout(timer);
  }, [pausedUntil, reload]);

  if (pausedUntil) return (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 14, backgroundColor: c.screen, padding: 24 }}>
      <T weight="700" size={20}>{pausedUntil === "admin" ? "P2P access suspended" : "P2P access paused"}</T>
      <T muted style={{ textAlign: "center" }}>{pauseMessage(pausedUntil)}</T>
      <Button title="Go to home" onPress={() => router.replace(state ? HOME[state.scope] : "/")} />
    </View>
  );
  if (!value) {
    if (!err) return <ScreenSkeleton />;
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 10, backgroundColor: c.screen, padding: 24 }}>
        <T muted style={{ textAlign: "center" }}>{err}</T>
      </View>
    );
  }
  return <P2PCtx.Provider value={value}>{children}</P2PCtx.Provider>;
}

export function useP2P() {
  const c = useContext(P2PCtx);
  if (!c) throw new Error("P2PProvider missing");
  return c;
}
