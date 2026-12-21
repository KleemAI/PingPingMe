"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CircleCheck, ScanFace, X } from "lucide-react";
import { Card } from "@/components/ui";
import { useP2P } from "@/lib/p2p/store";
import { cameraURL, problem, readCameraMessage, cameraCard, type CameraStatus } from "@/mobile/src/shared/faceCamera";

export function CameraCheck({ status }: { status: CameraStatus }) {
  const { cameraCheck } = useP2P();
  const [attempt, setAttempt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const card = cameraCard(status);
  const passed = status === "passed";
  const finish = useRef(cameraCheck);
  useLayoutEffect(() => { finish.current = cameraCheck; }, [cameraCheck]);
  const dialog = useRef<HTMLDialogElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const server = process.env.NEXT_PUBLIC_REALTIME_URL || (typeof window === "undefined" ? "" : window.location.origin);
  const url = cameraURL(server, attempt, server);
  const Icon = passed ? CircleCheck : ScanFace;

  const start = async () => {
    setBusy(true);
    setError("");
    const result = await cameraCheck({ step: card.step });
    if (!result.ok) setError(result.error);
    else if (!passed) {
      if (result.id && cameraURL(server, result.id, server)) setAttempt(result.id);
      else setError(problem.failed);
    }
    setBusy(false);
  };

  useEffect(() => {
    const modal = dialog.current;
    if (!modal || !url || passed) return;
    modal.showModal();
    const close = () => setAttempt("");
    const timeout = window.setTimeout(() => { close(); setError(problem.failed); }, 80000);
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== new URL(url).origin || event.source !== frame.current?.contentWindow) return;
      const msg = readCameraMessage(event.data, attempt);
      if (!msg) return;
      close();
      if (msg.error) setError(msg.error);
      if (msg.result) {
        setBusy(true);
        void finish.current({ step: "finish", attempt, result: msg.result }).then(reply => {
          if (!reply.ok) setError(reply.error);
          setBusy(false);
        });
      }
    };
    window.addEventListener("message", onMessage);
    return () => { clearTimeout(timeout); window.removeEventListener("message", onMessage); modal.close(); };
  }, [attempt, passed, url]);

  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-center gap-3">
        <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-[var(--accent-soft)] text-[var(--accent-strong)]">
          <Icon aria-hidden size={26} />
        </span>
        <div aria-live="polite">
          <p className="text-xs font-medium text-[var(--muted)]">{card.label}</p>
          <h2 className="text-lg font-semibold">{card.title}</h2>
        </div>
      </div>
      <p className="text-sm text-[var(--muted)]">{card.detail}</p>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      <button type="button" disabled={busy || !!attempt} onClick={() => void start()}
        className="min-h-11 rounded-xl bg-[var(--primary)] px-4 text-sm font-semibold text-[var(--on-primary)] disabled:opacity-50">
        {busy ? "Please wait…" : card.action}
      </button>
      {url && !passed && (
        <dialog ref={dialog} aria-label="Live face check" onCancel={() => setAttempt("")}
          className="m-auto w-[min(94vw,420px)] overflow-hidden rounded-3xl bg-[var(--surface)] text-inherit shadow-2xl backdrop:bg-black/60">
          <div className="flex items-center justify-between py-2 pl-5 pr-2">
            <strong>Live face check</strong>
            <button type="button" aria-label="Cancel face check" onClick={() => setAttempt("")} className="grid size-11 place-items-center rounded-full hover:bg-[var(--hover)]"><X size={21} /></button>
          </div>
          <iframe ref={frame} title="Local camera" allow="camera; microphone 'none'" src={url}
            referrerPolicy="origin" className="block h-[min(70dvh,520px)] w-full border-0" />
        </dialog>
      )}
    </Card>
  );
}
