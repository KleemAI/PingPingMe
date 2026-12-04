"use client";

import { useEffect, useRef, useState } from "react";
import { AtSign, Check, Loader2, Pencil, X } from "lucide-react";
import { Avatar, inputCls } from "@/components/ui";
import { tidyUsername, usernameProblem } from "@/lib/username";
import type { UsernameCheck } from "@/lib/types";

/** Waiting this long after the last key press before asking the server (the database is far away). */
const DEBOUNCE_MS = 450;

type Status =
  | { kind: "idle" } // their current username, nothing to check
  | { kind: "checking" }
  | { kind: "free" }
  | { kind: "bad"; error: string; suggestions: string[] };

async function post<T>(type: string, payload: Record<string, unknown>): Promise<{ ok: boolean; result?: T; error?: string; suggestions?: string[] }> {
  try {
    const res = await fetch("/api/actions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type, payload }) });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, result: data.result, error: data.error, suggestions: data.suggestions };
  } catch {
    return { ok: false, error: "Can't reach the server" };
  }
}

/**
 * "Claim your username": the random one we gave them (kusamaburrito2422) — keep it, or Edit to pick their own.
 * While they type: is it free? If not, "@Orange is taken" and free names close to it (Orange1, Orange12, Orange_…).
 */
export function ClaimUsername({ name, initial, onDone }: { name: string; initial: string; onDone: (username: string) => void }) {
  const [value, setValue] = useState(initial);
  const [editing, setEditing] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const asked = useRef(0); // only the newest answer counts
  const known = useRef(""); // a suggestion they picked: the server just said it's free

  useEffect(() => { if (editing) input.current?.focus(); }, [editing]);

  // check as they type: format here, availability on the server (debounced, one request)
  useEffect(() => {
    if (!editing) return;
    const u = value;
    if (u === initial) return setStatus({ kind: "idle" });
    if (u === known.current) return setStatus({ kind: "free" });
    const problem = usernameProblem(u);
    if (problem) return setStatus({ kind: "bad", error: problem, suggestions: [] });
    setStatus({ kind: "checking" });
    const n = ++asked.current;
    const t = setTimeout(async () => {
      const r = await post<UsernameCheck>("username.check", { username: u });
      if (n !== asked.current) return;
      if (!r.ok || !r.result) return setStatus({ kind: "bad", error: r.error ?? "Couldn't check that name", suggestions: [] });
      setStatus(r.result.available ? { kind: "free" } : { kind: "bad", error: r.result.error ?? `@${u} is taken`, suggestions: r.result.suggestions });
    }, DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [value, editing, initial]);

  /** A suggestion was checked on the server just now → free, no need to ask again. */
  const take = (s: string) => { asked.current++; known.current = s; setValue(s); setStatus({ kind: "free" }); setErr(""); input.current?.focus(); };
  const pick = (v: string) => { setValue(tidyUsername(v)); setErr(""); };
  const cancel = () => { asked.current++; setValue(initial); setEditing(false); setStatus({ kind: "idle" }); setErr(""); };

  const canGo = !busy && (status.kind === "idle" || status.kind === "free");
  const claim = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!canGo) return;
    setBusy(true); setErr("");
    const r = await post<{ username: string }>("username.claim", { username: value });
    setBusy(false);
    if (r.ok) return onDone(r.result?.username ?? value);
    if (r.suggestions?.length) setStatus({ kind: "bad", error: r.error ?? `@${value} is taken`, suggestions: r.suggestions });
    else setErr(r.error ?? "Couldn't save your username");
    setEditing(true);
  };

  return (
    <form onSubmit={claim} className="space-y-4" noValidate>
      <div className="text-center">
        <h2 className="text-[22px] font-bold leading-tight">Claim your username<br />to get started</h2>
        <p className="mt-1.5 text-[13.5px] text-[var(--muted)]">Keep it or edit it — people can find you by it</p>
      </div>

      <div className="rounded-[18px] border border-[var(--border)] bg-[var(--hover)] p-4">
        <div className="flex items-center gap-3.5">
          <Avatar name={name || value} size={54} />
          <div className="min-w-0 flex-1">
            <p className="text-[12.5px] text-[var(--muted)]">Your username</p>
            {!editing && <p className="truncate text-[18px] font-semibold">{value}</p>}
          </div>
          {!editing ? (
            <button type="button" onClick={() => setEditing(true)} className="glass-pill flex h-9 items-center gap-1.5 rounded-[12px] px-3 text-[13.5px] font-medium hover:brightness-110">
              <Pencil size={14} /> Edit
            </button>
          ) : (
            <button type="button" onClick={cancel} title="Keep the one we picked" aria-label="Cancel editing"
              className="flex h-9 w-9 items-center justify-center rounded-[12px] text-[var(--muted)] hover:bg-[var(--active)]"><X size={17} /></button>
          )}
        </div>

        {editing && (
          <div className="mt-3 space-y-2">
            <div className="relative">
              <AtSign size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[var(--muted)]" />
              <input ref={input} className={`${inputCls} h-11 pr-10 pl-9 text-[15px]`} value={value} onChange={(e) => pick(e.target.value)}
                aria-label="Username" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={30} aria-invalid={status.kind === "bad"} />
              <span className="absolute top-1/2 right-3 -translate-y-1/2">
                {status.kind === "checking" && <Loader2 size={16} className="animate-spin text-[var(--muted)]" />}
                {status.kind === "free" && <Check size={17} className="text-[var(--success,#16a34a)]" />}
              </span>
            </div>
            <p className="min-h-[18px] text-[12.5px]" aria-live="polite">
              {status.kind === "free" && <span className="text-[var(--success,#16a34a)]">@{value} is available</span>}
              {status.kind === "bad" && <span className="text-[var(--danger)]">{status.error}</span>}
              {status.kind === "checking" && <span className="text-[var(--muted)]">Checking…</span>}
              {status.kind === "idle" && <span className="text-[var(--muted)]">Letters, numbers, _ and . — 3 to 30 characters</span>}
            </p>
            {status.kind === "bad" && status.suggestions.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[12.5px] text-[var(--muted)]">Try:</span>
                {status.suggestions.map((s) => (
                  <button key={s} type="button" onClick={() => take(s)}
                    className="rounded-full border border-[var(--border-strong)] bg-[var(--input)] px-3 py-1 text-[13px] font-medium text-[var(--accent-strong)] transition hover:bg-[var(--active)]">@{s}</button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {err && <p role="alert" className="text-sm text-[var(--danger)]">{err}</p>}
      <button disabled={!canGo} className="flex h-11 w-full items-center justify-center gap-2 rounded-[14px] bg-[var(--primary)] font-semibold text-[var(--on-primary)] transition hover:brightness-90 disabled:opacity-60">
        {busy && <Loader2 size={16} className="animate-spin" />} Continue
      </button>
    </form>
  );
}
