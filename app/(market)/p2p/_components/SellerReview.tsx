"use client";

import Image from "next/image";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { BadgeCheck, Clock3, FileCheck2, FileUp, Landmark, ShieldCheck } from "lucide-react";
import { Card, PdfButton, inputCls } from "@/components/ui";
import { useP2P } from "@/lib/p2p/store";
import type { SellerApplication } from "@/lib/p2p/types";
import { bankCheck, fileIssue, fileLabel, idCheck, reviewConsent, reviewPath, reviewResult, reviewText,
  reviewTypes, statementHelp, uploadHelp, uploadWindow, reviewPreview, movementNotice } from "@/mobile/src/shared/sellerReview";

const button = "min-h-11 rounded-xl bg-[var(--primary)] px-4 text-sm font-semibold text-[var(--on-primary)] disabled:opacity-50";
const secondary = "min-h-11 rounded-xl border border-[var(--border-strong)] px-3 text-sm font-semibold hover:bg-[var(--hover)] disabled:opacity-50";
const muted = "text-sm text-[var(--muted)]";

export function SellerReview() {
  const { s, refresh, me, cameraCheck } = useP2P();
  const [id, setId] = useState<File>();
  const [bank, setBank] = useState<File[]>([]);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const review = s.sellerReview;
  if (review && review.status !== "changes") {
    const [title, body] = reviewText[review.status];
    const done = review.status === "approved";
    const Icon = done ? BadgeCheck : Clock3;
    return <Card className="flex items-start gap-3 p-4">
      <Icon className="mt-1 shrink-0 text-[var(--accent-strong)]" aria-hidden />
      <div role="status" className="space-y-1"><h2 className="font-semibold">{title}</h2><p className={muted}>{body}</p>
        {done && !me.payTo?.bank && !me.payTo?.upi && <p className={muted}>Add payment details in Profile to publish your products.</p>}
      </div>
    </Card>;
  }
  const pick = (files: File[], statement: boolean) => {
    if (!files.length) return;
    const issue = fileIssue(files, statement);
    setError(issue);
    setConsent(false);
    if (statement) setBank(issue ? [] : files);
    else setId(issue ? undefined : files[0]);
  };
  const submit = async () => {
    if (!id || !bank.length || !consent || busy) return;
    const body = new FormData();
    body.append("consent", "true");
    body.append("identity", id);
    bank.forEach(file => body.append("statement", file));
    setBusy(true);
    setError("");
    try {
      const response = await fetch(reviewPath, { method: "POST", body });
      if (response.status === 409) await refresh();
      await reviewResult(response);
      await refresh();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };

  return <Card className="space-y-4 p-4">
    <div className="flex items-center gap-3">
      <ShieldCheck className="shrink-0 text-[var(--accent-strong)]" size={28} aria-hidden />
      <div><p className={muted}>Movement check passed</p><h2 className="text-lg font-semibold">Submit documents for review</h2></div>
    </div>
    <p className={muted}>{uploadWindow}</p>
    {process.env.NEXT_PUBLIC_REALTIME_URL === "https://api-test.pingpingme.now" &&
      <p role="alert">Test server. Use sample files only. Do not upload real IDs or bank statements.</p>}
    {review?.reason && <p role="alert" className="rounded-xl bg-amber-500/10 p-3 text-sm"><strong>Changes requested</strong><br />{review.reason}</p>}
    {!id && !bank.length && <button className="text-sm font-semibold text-[var(--accent-strong)]" disabled={busy}
      onClick={async () => { const reply = await cameraCheck({ step: "reset" }); if (!reply.ok) setError(reply.error); }}>Retake face check</button>}
    <p className={muted}>{uploadHelp}</p>
    {[false, true].map(statement => {
      const files = statement ? bank : id ? [id] : [];
      const Icon = files.length ? FileCheck2 : statement ? Landmark : FileUp;
      const title = statement ? "Bank statements" : "Original identity document";
      return <div key={title} className="space-y-1.5">
        <label className="flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border border-[var(--border-strong)] p-3 hover:bg-[var(--hover)] focus-within:ring-2 focus-within:ring-[var(--accent)]">
          <Icon size={21} className="shrink-0 text-[var(--accent-strong)]" aria-hidden />
          <span className="min-w-0 flex-1 text-sm font-semibold">{title}
            {files.map((f, i) => <span key={i} className="block truncate text-xs font-normal text-[var(--muted)]">{f.name}</span>)}
          </span>
          <span className="text-sm font-semibold text-[var(--accent-strong)]">{files.length ? "Replace" : "Choose"}</span>
          <input className="sr-only" type="file" aria-label={title} accept={reviewTypes.join(",")} multiple={statement} disabled={busy}
            onChange={e => { pick(Array.from(e.target.files ?? []), statement); e.target.value = ""; }} />
        </label>
        {statement && <p className={muted}>{statementHelp}</p>}
      </div>;
    })}
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1 size-4 shrink-0" checked={consent} disabled={busy}
      onChange={e => setConsent(e.target.checked)} />{reviewConsent}</label>
    {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
    <button className={button + " w-full"} disabled={!id || !bank.length || !consent || busy} onClick={submit}>{busy ? "Submitting…" : "Submit for admin review"}</button>
  </Card>;
}

function Application({ item, onDone }: { item: SellerApplication; onDone: (message: string) => void }) {
  const [identityChecked, setId] = useState(false);
  const [statementChecked, setBank] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mail = item.status === "email_pending";
  const url = reviewPath + "/" + item.id;
  const [preview, setPreview] = useState<{ slot: number; uri: string }>();
  const [opened, setOpened] = useState<number[]>([]);
  const frame = useRef<HTMLIFrameElement>(null);
  const complete = item.documents.length > 0 && item.documents.every((_, i) => opened.includes(i));
  const openFile = async (slot: number) => {
    setError("");
    setPreview(undefined);
    setBusy(true);
    try {
      const uri = await reviewPreview(await fetch(url + "/files/" + slot, { cache: "no-store" }), item.documents[slot]);
      setPreview({ slot, uri });
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  const loaded = useCallback(() => {
    if (preview) setOpened(prev => prev.includes(preview.slot) ? prev : [...prev, preview.slot]);
  }, [preview]);
  const failed = () => {
    setPreview(undefined);
    setError("Couldn't display this file. Ask for a readable copy.");
  };
  useLayoutEffect(() => {
    if (!preview || !frame.current) return;
    const viewer = frame.current.contentWindow;
    const receive = (event: MessageEvent) => {
      if (!viewer || event.origin !== location.origin || event.source !== viewer || typeof event.data !== "string") return;
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      if (message?.type === "ready") viewer.postMessage(JSON.stringify({ office: "load", url: preview.uri, editable: false }), location.origin);
      if (message?.type === "loaded") loaded();
      if (message?.type === "error") failed();
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [preview, loaded]);
  const decide = async (action: "approve" | "changes" | "retry") => {
    setBusy(true);
    setError("");
    try {
      const status = await reviewResult(await fetch(url, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, identityChecked, statementChecked, reason }),
      }));
      onDone(status === "email_pending" ? "Email not sent. Check the mail service and retry." : status === "approved" ? "Approval email sent. Selling enabled." : "Changes requested.");
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  };
  return <div className="space-y-3 border-t border-[var(--border)] py-4">
    <div><p className="font-semibold">{item.name} · {item.role}</p><p className={muted + " break-all"}>{item.email}</p></div>
    {mail ? <>
      <p className={muted}>Approved · confirmation email pending. Selling stays locked until the email is sent.</p>
      <button className={button} disabled={busy} onClick={() => decide("retry")}>Retry approval email</button>
    </> : <>
      <p className={muted}>Device reported blink and head turn · {new Date(item.submittedAt).toLocaleDateString("en-IN")}</p>
      <p className={muted}>{movementNotice}</p>
      <p className={muted}>Files opened · {opened.length} of {item.documents.length}</p>
      <div className="flex flex-wrap gap-2">
        {item.documents.map((ext, slot) => {
          const label = fileLabel(slot, item.documents.length);
          const content = <><FileCheck2 size={16} aria-hidden />{label} · {ext.toUpperCase()}</>;
          const style = secondary + " inline-flex items-center gap-2";
          return ext === "pdf"
            ? <PdfButton key={slot} name={label + ".pdf"} url={url + "/files/" + slot} reviewPreview={() => openFile(slot)} disabled={busy} className={style}>{content}</PdfButton>
            : <button className={style} key={slot} disabled={busy} onClick={() => openFile(slot)}>{content}</button>;
        })}
      </div>
      {preview && <div className="space-y-2">
        {item.documents[preview.slot] === "pdf"
          ? <iframe key={preview.slot} ref={frame} className="h-[60vh] w-full" title="Private PDF" src="/office-editor/pdf.html" />
          : <Image unoptimized className="max-h-[65vh] w-full object-contain" width={800} height={900} src={preview.uri} alt="Private document" onLoad={loaded} onError={failed} />}
        <button className={secondary} onClick={() => setPreview(undefined)}>Close document</button>
      </div>}
      <label className="flex gap-2 text-sm"><input type="checkbox" disabled={!complete} checked={identityChecked} onChange={e => setId(e.target.checked)} />{idCheck}</label>
      <label className="flex gap-2 text-sm"><input type="checkbox" disabled={!complete} checked={statementChecked} onChange={e => setBank(e.target.checked)} />{bankCheck}</label>
      <button className={button} disabled={busy || !complete || !identityChecked || !statementChecked || !!reason.trim()} onClick={() => decide("approve")}>Approve &amp; send email</button>
      <details className="text-sm">
        <summary className="cursor-pointer py-2 font-semibold">Request corrections</summary>
        <textarea className={inputCls + " mb-2"} aria-label="Corrections needed" placeholder="Explain what needs to change. Leave out private details." maxLength={300} value={reason} onChange={e => setReason(e.target.value)} />
        <button className={secondary} disabled={busy || !reason.trim()} onClick={() => decide("changes")}>Return to seller</button>
      </details>
    </>}
    {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
  </div>;
}

export function ReviewQueue() {
  const { s, refresh } = useP2P();
  const [message, setMessage] = useState("");
  const items = s.sellerApplications;
  if (!items) return null;
  return <Card className="p-4">
    <h2 className="flex items-center gap-2 py-2 font-semibold">
      <ShieldCheck size={20} className="text-[var(--accent-strong)]" aria-hidden />Seller reviews ({items.length})
    </h2>
    {!items.length && <p className={muted}>No applications waiting.</p>}
    {items.map(item => <Application key={item.id + item.status} item={item} onDone={note => { setMessage(note); void refresh(); }} />)}
    {message && <p role="status" className={muted}>{message}</p>}
  </Card>;
}
