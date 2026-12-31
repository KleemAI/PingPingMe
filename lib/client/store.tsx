"use client";

import { AdChoice } from "@/components/AdChoice";
import { createContext, startTransition, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createVersionSync } from "@/mobile/src/shared/versionSync";
import { meetingCode } from "@/mobile/src/shared/meetings";
import { useRouter } from "next/navigation";
import { io, type Socket } from "socket.io-client";
import type { AppState, ResellerState, TeamState, Attachment } from "../types";
import { preparePhoto } from "./media";
import { browserProductPhoto } from "@/mobile/src/shared/productPhotos";
import { orderAlerts } from "./orderAlerts";
import { quietly, track } from "./busy";
import { clearOutbox } from "./outbox";
import { createPeopleFeed } from "./peopleFeed";

/** Things the app does by itself while a chat is open (mark it read): no loader for these. */
const automatic = (type: string, p: Record<string, unknown>) =>
  type === "conv.read" || type === "pm.read" || type === "group.read" || (type === "chat.unread" && p.on === false);
const wait = <T,>(quiet: boolean, work: () => Promise<T>) => (quiet ? quietly(work) : track(work));

import { emitNotice, type Notice } from "./notices";
import { NewOrderAlert } from "@/components/NewOrderAlert";
import { LiveNotices } from "@/components/LiveNotices";
import { ConfirmHost } from "@/components/Confirm";
import { CallProvider } from "@/components/calls/CallProvider";
import { emitCallEvent } from "./calls/events";
import { onTypingEvent, setTypingSocket } from "./typing";
import type { CallView } from "../types";


/** NestJS backend address for Socket.IO (set from API_URL in next.config.mjs). Empty = built-in server, polling only. */
const REALTIME_URL = process.env.NEXT_PUBLIC_REALTIME_URL ?? "";
/** true when Socket.IO pushes live updates (NestJS backend); otherwise the app polls. */
export const HAS_SOCKET = !!REALTIME_URL;

/** Opened from a phone on Wi-Fi? "localhost" would mean the phone — use this page's host instead. */
function realtimeOrigin() {
  if (typeof window === "undefined") return REALTIME_URL;
  return REALTIME_URL.replace(/\/\/(localhost|127\.0\.0\.1)(?=[:/]|$)/, `//${window.location.hostname}`);
}

type Toast = { id: number; text: string; kind: "ok" | "error" };

export type ActOpts = { quiet?: boolean; silent?: boolean };

type Ctx = {
  state: AppState | null;
  peopleFeed: ReturnType<typeof createPeopleFeed>;
  /** opts.quiet: no loader (BusyBar) · opts.silent: no error toast (the caller shows the failure itself, e.g. a "Not sent" bubble) */
  act: (type: string, payload?: Record<string, unknown>, okText?: string, opts?: ActOpts) => Promise<unknown>;
  refresh: () => Promise<void>;
  toast: (text: string, kind?: Toast["kind"]) => void;
  upload: (f: File, opts?: { productPhoto?: "original" | "edited" }) => Promise<Attachment>;
  now: number;
};

const StoreCtx = createContext<Ctx | null>(null);

/**
 * Scheduled messages changed here (scheduled, edited, cancelled, sent now): the lists (useScheduled) re-read at once
 * instead of waiting for the whole app state to reload first.
 */
const scheduledListeners = new Set<() => void>();
export function onScheduledChange(fn: () => void) { scheduledListeners.add(fn); return () => { scheduledListeners.delete(fn); }; }

/** Where each kind of account belongs. */
export const HOME: Record<AppState["scope"], string> = { team: "/inbox/customer", reseller: "/portal/people", customer: "/c/people" };

function loginPath() {
  const code = location.pathname === "/meet" && meetingCode(location.hash);
  return code ? "/login#meeting=" + code : "/login";
}

export function StoreProvider({ children, expect }: { children: React.ReactNode; expect: AppState["scope"] | AppState["scope"][] }) {
  // a string key keeps the callbacks below stable even when an array literal is passed
  const allowedKey = Array.isArray(expect) ? expect.join(",") : expect;
  const [state, setState] = useState<AppState | null>(null);
  const [peopleFeed] = useState(createPeopleFeed);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const version = useRef(0);
  const router = useRouter();

  const toast = useCallback((text: string, kind: Toast["kind"] = "ok") => {
    const id = Math.random();
    setToasts((t) => [...t, { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === "error" ? 5000 : 2500);
  }, []);

  const refresh = useCallback(async () => {
    let res: Response;
    try {
      res = await fetch(`/api/state?v=${version.current}`, { cache: "no-store" });
    } catch {
      return; // offline / server restarting — keep showing the last data
    }
    if (res.status === 401 || res.status === 403) {
      if (!signingOut) router.replace(loginPath());
      return;
    }
    if (!res.ok) return;
    const data = await res.json();
    if (data.unchanged) { void peopleFeed.load(data.version); return; }
    if (data.version < version.current) return;
    version.current = data.version;
    const s = data.state as AppState;
    if (!allowedKey.split(",").includes(s.scope)) {
      router.replace(HOME[s.scope]);
      return;
    }
    void peopleFeed.load(data.version);
    setState(s);
  }, [allowedKey, peopleFeed, router]);
  const syncState = useMemo(() => createVersionSync(() => version.current, refresh), [refresh]);

  // Live updates. With the NestJS backend, Socket.IO pushes "changed" after every write
  // (signed in with the session cookie); a slow poll stays on as a safety net.
  // With the built-in server, poll a cheap version check every 3 s.
  useEffect(() => {
    refresh();
    let socket: Socket | null = null;
    let live = false;
    if (REALTIME_URL) {
      const local = process.env.NODE_ENV === "development" && REALTIME_URL === "https://127.0.0.1:4443";
      socket = io(local ? window.location.origin : realtimeOrigin(), {
        // The Next dev proxy forwards HTTP but does not reliably upgrade WebSockets.
        // Socket.IO long polling still delivers incoming call events immediately.
        withCredentials: true, transports: local ? ["polling"] : ["websocket", "polling"],
        ...(local ? { path: "/dev-socket", addTrailingSlash: false } : {}),
      });
      socket.on("ready", ({ version }: { version: number }) => {
        live = true;
        setTypingSocket(socket);
        orderAlerts.connect(id => socket?.emit("p2p_order_viewed", id));
        void peopleFeed.load(version);
        refresh();
        emitCallEvent({ type: "ready" });
      });
      socket.on("changed", ({ version }: { version: number }) => {
        void peopleFeed.load(version);
        void syncState(version);
      });
      socket.on("p2p_order", orderAlerts.receive);
      socket.on("p2p_order_viewed", orderAlerts.dismiss);
      socket.on("notice", orderAlerts.notice);
      socket.on("notice", (n: Notice) => emitNotice(n)); // what my phone gets as a push (a message, a P2P order step…)
      // voice / video calls: the call manager (components/calls/CallProvider) rings, updates and closes calls
      socket.on("call:incoming", (p: { call?: CallView }) => { if (p?.call) emitCallEvent({ type: "incoming", call: p.call }); });
      socket.on("call:update", (p: { call?: CallView }) => { if (p?.call) emitCallEvent({ type: "update", call: p.call }); });
      socket.on("call:ended", (p: { call?: CallView }) => { if (p?.call) emitCallEvent({ type: "ended", call: p.call }); });
      socket.on("typing", onTypingEvent); // "typing…" in one of my chats (lib/client/typing.ts)
      socket.on("disconnect", () => { live = false; setTypingSocket(null); orderAlerts.connect(); });
      // (also sent when you sign out here: logout() is already going to /login — a second, client-side navigation would
      // be cut off by it and show "Failed to fetch RSC payload")
      socket.on("auth_error", () => { if (!signingOut) router.replace(loginPath()); });
    }
    let tick = 0;
    const id = setInterval(() => {
      startTransition(() => setNow(Date.now()));
      tick++;
      if (document.hidden) return;
      if (!live || tick % 5 === 0) refresh();
    }, 3000);
    return () => { clearInterval(id); setTypingSocket(null); orderAlerts.connect(); socket?.close(); };
  }, [peopleFeed, refresh, router, syncState]);

  const act = useCallback(
    // the loader (BusyBar) stays on until the screen shows the result, not just until the server answers
    (type: string, payload: Record<string, unknown> = {}, okText?: string, opts: ActOpts = {}) => wait(!!opts.quiet || automatic(type, payload), async () => {
      let res: Response;
      try {
        res = await fetch("/api/actions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type, payload }) });
      } catch {
        if (!opts.silent) toast("Can't reach the server", "error");
        // "offline": the toast already said it (callers skip a second one); silent callers show the reason themselves
        throw new Error(opts.silent ? "No connection to the server" : "offline");
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (!opts.silent) toast(data.error ?? "Something went wrong", "error");
        throw new Error(data.error ?? "Something went wrong");
      }
      if (type === "msg.delete" && Array.isArray(payload.callLogIds)) {
        // No delivery receipts or app-wide state change for a private call hide.
        return data.result;
      }
      if (okText) toast(okText);
      if ((type.startsWith("task.") || type === "pm.read" || type === "p2p.shop.message" || type === "p2p.shop.turn" || type === "p2p.shop.toggle") && Number.isSafeInteger(data.version)) {
        // These writes are complete at commit. No delayed delivery check is needed.
        await Promise.all([syncState(data.version), peopleFeed.load(data.version)]);
        return data.result;
      }
      if (type.startsWith("scheduled.")) {
        // nothing on screen waits for the whole app state here: answer now, reload it in the background
        for (const fn of scheduledListeners) fn();
        void refresh();
      } else if (opts.silent) void refresh(); // instant send: the bubble is on screen already, ✓ as soon as the server has it
      else await refresh();
      // pick up async delivery receipts shortly after sending
      setTimeout(refresh, 1800);
      return data.result;
    }),
    [peopleFeed, refresh, syncState, toast]
  );

  const upload = useCallback((picked: File, opts?: { productPhoto?: "original" | "edited" }) => track(async () => {
    const { file: f, preview } = opts?.productPhoto
      ? { file: opts.productPhoto === "edited" ? picked : await browserProductPhoto(picked), preview: undefined }
      : await preparePhoto(picked);
    const fd = new FormData();
    if (preview) { fd.append("preview", preview.preview); fd.append("w", String(preview.w)); fd.append("h", String(preview.h)); } // before "file"
    fd.append("file", f);
    const res = await fetch("/api/upload", { method: "POST", body: fd });
    const data = await res.json().catch(() => ({ error: `Upload failed (${res.status})` }));
    if (!res.ok) { toast(data.error ?? "Upload failed", "error"); throw new Error(data.error); }
    return data as Attachment;
  }), [toast]);

  return (
    <StoreCtx.Provider value={{ state, peopleFeed, act, refresh, toast, upload, now }}>
      <CallProvider><AdChoice user={state?.me.id}>{children}</AdChoice><NewOrderAlert /></CallProvider>
      <LiveNotices />
      <ConfirmHost />
      <div className="pointer-events-none fixed bottom-4 left-1/2 z-[220] flex -translate-x-1/2 flex-col items-center gap-2">
        {toasts.map((t) => (
          <div key={t.id} className={`animate-pop rounded-[14px] border border-white/12 px-4 py-2.5 text-sm text-white shadow-lg ${t.kind === "error" ? "bg-[#d93a4a]" : "bg-[#1b1e23]"}`}>
            {t.text}
          </div>
        ))}
      </div>
    </StoreCtx.Provider>
  );
}

export function useStore() {
  const c = useContext(StoreCtx);
  if (!c) throw new Error("StoreProvider missing");
  return c;
}

export function useTeam() {
  const s = useStore();
  return { ...s, team: s.state as TeamState | null };
}

export function useReseller() {
  const s = useStore();
  return { ...s, rs: s.state as ResellerState | null };
}

/** set by logout(): the page is about to load /login itself, so live updates must not navigate there too */
let signingOut = false;

export async function logout() {
  signingOut = true;
  clearOutbox(); // unsent messages belong to this account only
  await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
  window.location.replace("/login");
}
