"use client";

import { useEffect, useState } from "react";
import { AppWindow, ArrowUpRight, Download, FileText, Loader2, ShieldCheck } from "lucide-react";
import { browserPdf, canSharePdf, downloadPdfHint, openBrowserPdf, privatePdfHint } from "@/mobile/src/shared/pdf";

export type PdfSource = { name: string; url: string; reviewPreview?: () => void };

export function PdfOptions({ name, url, reviewPreview, close }: PdfSource & { close: () => void }) {
  const [file, setFile] = useState<File>();
  const [error, setError] = useState("");
  const [sharing, setSharing] = useState(false);
  const privateFile = !!reviewPreview;
  useEffect(() => {
    const controller = new AbortController();
    fetch(url, { cache: "no-store", redirect: "error", signal: controller.signal })
      .then(res => browserPdf(res, name, privateFile))
      .then(pdf => { if (!controller.signal.aborted) setFile(pdf); })
      .catch(() => { if (!controller.signal.aborted) setError("Couldn’t open this PDF. Close and try again."); });
    return () => controller.abort();
  }, [url, name, privateFile]);

  const share = async () => {
    if (!file || sharing) return;
    setError("");
    setSharing(true);
    try {
      await navigator.share({ files: [file] });
      close();
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError("Couldn’t open another app. Download the PDF instead.");
    } finally { setSharing(false); }
  };
  const row = "flex min-h-14 w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-[15px] font-semibold hover:bg-[var(--hover)] focus-visible:ring-2 focus-visible:ring-[var(--accent)] disabled:opacity-50";
  return <>
    <div className="mb-3 flex items-center gap-3 rounded-2xl bg-[var(--panel-2)] p-3">
      <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-300"><FileText aria-hidden size={23} /></span>
      <p className="min-w-0 break-words text-sm font-semibold">{name}</p>
    </div>
    {privateFile && <p className="mb-2 px-1 text-sm text-[var(--muted)]">{privatePdfHint}</p>}
    {reviewPreview && <button type="button" className={row} onClick={() => { close(); reviewPreview(); }}>
      <ShieldCheck size={20} aria-hidden />Preview here
    </button>}
    {!file && !error && <p role="status" className="flex items-center gap-2 p-3 text-sm"><Loader2 className="animate-spin" size={17} />Preparing PDF…</p>}
    {file && <>
      {!privateFile && <button type="button" className={row} onClick={() => { openBrowserPdf(file, false); close(); }}>
        <ArrowUpRight size={20} aria-hidden />Open in browser
      </button>}
      {canSharePdf(file) && <button type="button" className={row} disabled={sharing} onClick={share}>
        <AppWindow size={20} aria-hidden />Open with another app
      </button>}
      <button type="button" className={row} onClick={() => { openBrowserPdf(file, true); close(); }}>
        <Download className="shrink-0" size={20} aria-hidden />
        <span>Download PDF<span className="mt-0.5 block text-[13px] font-normal text-[var(--muted)]">{downloadPdfHint}</span></span>
      </button>
    </>}
    {error && <p role="alert" className="mt-2 text-sm text-[var(--danger)]">{error}</p>}
  </>;
}
