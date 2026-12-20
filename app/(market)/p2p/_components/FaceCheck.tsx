"use client";

import { useState } from "react";
import { CircleCheck, RotateCcw, ScanFace, ScanLine } from "lucide-react";
import { useP2P } from "@/lib/p2p/store";
import { Card } from "@/components/ui";
import { CameraCheck } from "./CameraCheck";

/** A seller-level fixture. Only an opted-in local API returns this field. */
export function FaceCheck() {
  const { s, simulateFace } = useP2P();
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const status = s.faceSimulation;
  if (s.faceCamera && process.env.NODE_ENV === "development") return <CameraCheck key={s.faceCamera} status={s.faceCamera} />;
  if (!status || process.env.NODE_ENV !== "development") return null;

  const passed = status === "passed";
  const failed = status === "failed" && !choosing;
  const Icon = passed ? CircleCheck : failed ? ScanLine : ScanFace;
  const submit = async (scenario: "live" | "photo" | "reset") => {
    setBusy(true);
    setError("");
    const result = await simulateFace(scenario);
    if (result.ok) setChoosing(false);
    else setError(result.error);
    setBusy(false);
  };

  const primary = "min-h-11 rounded-xl bg-[var(--primary)] px-4 text-sm font-semibold text-[var(--on-primary)] disabled:opacity-50";
  const secondary = "min-h-11 rounded-xl border border-[var(--border-strong)] px-4 text-sm font-semibold hover:bg-[var(--hover)] disabled:opacity-50";
  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-center gap-3">
        <span className={`grid size-12 shrink-0 place-items-center rounded-2xl ${passed ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : failed ? "bg-amber-500/10 text-amber-800 dark:text-amber-200" : "bg-[var(--accent-soft)] text-[var(--accent-strong)]"}`}>
          <Icon size={26} aria-hidden />
        </span>
        <div aria-live="polite">
          <p className="text-xs font-medium text-[var(--muted)]">Seller verification · Simulation</p>
          <h2 className="text-lg font-semibold">{passed ? "Face check passed" : failed ? "Face check failed" : "Live face check"}</h2>
        </div>
      </div>
      <p className="text-sm text-[var(--muted)]">
        {passed ? "Your ads stay private until seller approval."
          : failed ? "The simulated still photo failed. Try again and choose Simulate pass."
          : choosing ? "Choose a test result. No camera or photo is used."
          : "Try a simulated liveness check for all your pending ads. Your camera stays off."}
      </p>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      <div className="flex flex-wrap gap-2" aria-busy={busy}>
        {passed ? (
          <button type="button" className={`${secondary} inline-flex items-center gap-2`} disabled={busy} onClick={() => submit("reset")}>
            <RotateCcw size={15} aria-hidden /> Reset simulation
          </button>
        ) : choosing ? (
          <>
            <button type="button" className={primary} disabled={busy} onClick={() => submit("live")}>Simulate pass</button>
            <button type="button" className={secondary} disabled={busy} onClick={() => submit("photo")}>Simulate failure</button>
            <button type="button" className="min-h-11 px-3 text-sm font-semibold text-[var(--muted)]" disabled={busy} onClick={() => { setChoosing(false); setError(""); }}>Cancel</button>
          </>
        ) : (
          <button type="button" className={primary} disabled={busy} onClick={() => setChoosing(true)}>{failed ? "Try again" : "Start face check"}</button>
        )}
      </div>
    </Card>
  );
}
