"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileType2, FolderOpen, Loader2, ScanLine, Search, Upload } from "lucide-react";
import { useStore } from "@/lib/client/store";
import { editedAgo, fileSize, KIND_COLOR, officeCall, openableType, settleSaves, type OfficeDoc, type OfficeDocInfo } from "@/lib/office";
import { Button, inputCls, Modal } from "@/components/ui";
import { ask } from "@/components/Confirm";

const api = (path: string, init?: RequestInit) => fetch(path, init);
type PageMsg = { type: string; sign?: boolean; supportsImages?: boolean; b64?: string; pages?: number; title?: string; dirty?: boolean; message?: string; id?: string };

/** how many recent PDFs the scan page's start screen lists */
const RECENT = 8;
/** your Office PDFs, newest first */
async function fetchPdfs() {
  await settleSaves();
  return (await officeCall<OfficeDocInfo[]>(api, "")).filter((f) => f.kind === "pdf").sort((a, b) => b.updatedAt - a.updatedAt);
}

const isDark = () => document.documentElement.classList.contains("dark");

/**
 * Scanner: scan pages with the camera (or pick photos), straighten them, pick a filter and save them as one PDF — the
 * scan page (/office-editor/scan.html) does the work; the finished PDF is saved as an Office file and opened.
 * The page's start screen lists your recent PDFs ({office:"recent"}) and has a "Sign a PDF" tile ({type:"sign"}), which
 * opens one of your Office PDFs (or one from this computer) straight in the signature tool.
 */
export default function ScannerPage() {
  const { toast, upload } = useStore();
  const router = useRouter();
  const frame = useRef<HTMLIFrameElement>(null);
  // the scan page stays hidden until it is ready and has the app's theme (no white flash); shown anyway after 10 s
  const [pageShown, setPageShown] = useState(false);
  useEffect(() => { const t = setTimeout(() => setPageShown(true), 10000); return () => clearTimeout(t); }, []);
  const dirty = useRef(false);
  const [signOpen, setSignOpen] = useState(false);
  const [signError, setSignError] = useState("");
  const supportsImages = useRef(false);
  const [pdfs, setPdfs] = useState<OfficeDocInfo[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  const post = (m: Record<string, unknown>) => frame.current?.contentWindow?.postMessage(JSON.stringify(m), "*");

  /** the newest PDFs → the scan page's "Recent" list (quietly: the page simply shows none if this fails) */
  const names = useRef(new Map<string, string>()); // id → name, so an opened file shows its name while it loads
  const sendRecent = useCallback(async () => {
    try {
      const list = await fetchPdfs();
      names.current = new Map(list.map((f) => [f.id, f.title]));
      post({ office: "recent", items: list.slice(0, RECENT).map((f) => ({ id: f.id, title: f.title, updatedAt: f.updatedAt })) });
    } catch { post({ office: "recent", items: [] }); }
  }, []);

  // messages from the scan page
  useEffect(() => {
    const on = async (ev: MessageEvent) => {
      if (ev.source !== frame.current?.contentWindow || typeof ev.data !== "string") return;
      let m: PageMsg;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.type === "ready") { post({ office: "load", dark: isDark(), native: false }); void sendRecent(); setTimeout(() => setPageShown(true), 80); }
      else if (m.type === "sign") {
        supportsImages.current = m.supportsImages === true;
        openSignRef.current();
      }
      else if (m.type === "signError") {
        setSignError(m.message || "Couldn't open this image");
        setBusy(false);
      }
      else if (m.type === "open" && typeof m.id === "string" && m.id) void leaveToRef.current(`/office/${m.id}${names.current.get(m.id) ? `?name=${encodeURIComponent(names.current.get(m.id)!)}` : ""}`);
      else if (m.type === "dirty") dirty.current = !!m.dirty;
      else if (m.type === "error") toast(m.message || "Something went wrong with the scan", "error");
      else if (m.type === "scanned" && m.b64) {
        try {
          const bin = atob(m.b64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          const name = `${(m.title || "Scan").replace(/[\\/:*?"<>|]+/g, " ").trim() || "Scan"}.pdf`;
          const up = await upload(new File([bytes], name, { type: "application/pdf" }));
          const doc = await officeCall<OfficeDoc>(api, "/import", { body: { fileId: up.id } });
          if (m.sign) {
            await leaveToRef.current(`/office/${doc.id}?sign=1`);
            setBusy(false);
            return;
          }
          post({ office: "saveResult", ok: true });
          dirty.current = false;
          void sendRecent();
          toast(m.pages ? `Saved ${m.pages} page${m.pages === 1 ? "" : "s"} as a PDF` : "Saved as a PDF");
          router.push(`/office/${doc.id}?name=${encodeURIComponent(doc.title)}`);
        } catch (e) {
          const message = e instanceof Error && e.message ? e.message : "Couldn't save the PDF";
          if (m.sign) {
            setSignError(message);
            setBusy(false);
            return;
          }
          post({ office: "saveResult", ok: false, message });
          toast(message, "error");
        }
      }
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [router, toast, upload, sendRecent]);

  // the app's light / dark switch
  useEffect(() => {
    let dark = isDark();
    const obs = new MutationObserver(() => {
      const now = isDark();
      if (now === dark) return;
      dark = now;
      post({ office: "theme", dark: now });
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => obs.disconnect();
  }, []);

  // pages not saved yet: closing / reloading the tab asks first, and so does a link in the app (sidebar etc.)
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty.current) e.preventDefault(); };
    const click = async (e: MouseEvent) => {
      if (!dirty.current || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return;
      e.preventDefault();
      e.stopPropagation();
      if (await ask({ title: "Leave without saving?", message: "Your scanned pages aren't saved yet and will be lost.", ok: "Leave", danger: true })) {
        dirty.current = false;
        router.push(url.pathname + url.search + url.hash);
      }
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", click, true);
    return () => { window.removeEventListener("beforeunload", warn); document.removeEventListener("click", click, true); };
  }, [router]);

  const loadPdfs = useCallback(async () => {
    try {
      await settleSaves();
      setPdfs(await fetchPdfs());
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't load your PDFs", "error");
      setPdfs((p) => p ?? []);
    }
  }, [toast]);

  const openSign = () => { setSignError(""); setSignOpen(true); setQuery(""); setPdfs(null); void loadPdfs(); };

  const leaveTo = async (href: string) => {
    if (dirty.current && !(await ask({ title: "Leave without saving?", message: "Your scanned pages aren't saved yet and will be lost.", ok: "Leave", danger: true }))) return false;
    dirty.current = false;
    router.push(href);
    return true;
  };

  // (the message handler is set up once; these refs always call the latest versions)
  const openSignRef = useRef(openSign);
  const leaveToRef = useRef(leaveTo);
  useEffect(() => { openSignRef.current = openSign; leaveToRef.current = leaveTo; });

  const q = query.trim().toLowerCase();
  const shown = pdfs && q ? pdfs.filter((f) => f.title.toLowerCase().includes(q)) : pdfs;

  const signDoc = async (id: string) => { if (!(await leaveTo(`/office/${id}?sign=1`))) setBusy(false); };

  const signLocal = async (f?: File) => {
    if (!f) return;
    setSignError("");
    if (f.type.startsWith("image/") || /\.(jpe?g|png|webp)$/i.test(f.name)) {
      if (!supportsImages.current) { setSignError("This server needs a Scanner update. Scan the photo first, then sign the saved PDF."); return; }
      const scanner = frame.current?.contentWindow;
      if (!scanner) { setSignError("Reopen Scanner and try again."); return; }
      setBusy(true);
      scanner.postMessage({ office: "signDocument", image: f, title: f.name.replace(/\.[^.]+$/, "") }, window.location.origin);
      return;
    }
    const t = openableType(f.name, f.type);
    if ("error" in t || t.mime !== "application/pdf") { setSignError("Choose a PDF or an image."); return; }
    setBusy(true);
    try {
      const up = await upload(new File([f], t.name, { type: t.mime }));
      const doc = await officeCall<OfficeDoc>(api, "/import", { body: { fileId: up.id } });
      await signDoc(doc.id);
    } catch (e) { setSignError(e instanceof Error ? e.message : "Couldn't open this PDF"); setBusy(false); }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-2.5 px-4 py-2.5 md:px-6">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-[var(--accent-soft)] text-[var(--accent-strong)]">
          <ScanLine size={17} />
        </span>
        <h1 className="text-xl font-semibold tracking-tight">Scanner</h1>
        <p className="hidden min-w-0 truncate text-[13px] text-[var(--muted)] sm:block">Scan papers into clean PDFs, or sign one</p>
      </div>
      <div className="relative min-h-0 flex-1 border-t border-[var(--border)]">
        <iframe ref={frame} src="/office-editor/scan.html" title="Scanner" allow="camera"
          className={`absolute inset-0 h-full w-full border-0 bg-[var(--bg-app)] transition-opacity duration-150 ${pageShown ? "opacity-100" : "opacity-0"}`} />
        {!pageShown && <div className="pointer-events-none absolute inset-0 flex items-center justify-center"><Loader2 size={22} className="animate-spin text-[var(--accent-strong)]" /></div>}
      </div>
      <input ref={fileInput} type="file" accept="application/pdf,.pdf,image/*" hidden onChange={(e) => { void signLocal(e.target.files?.[0]); e.target.value = ""; }} />

      <Modal open={signOpen} onClose={() => !busy && setSignOpen(false)} title="Sign a PDF">
        <div className="space-y-3">
          <p className="-mt-1 text-[13px] text-[var(--muted)]">Choose a PDF or a document photo. Photos become PDFs for signing.</p>
          <div className="relative">
            <Search size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-[var(--muted)]" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search your PDFs" aria-label="Search your PDFs"
              className={`${inputCls} pl-10`} disabled={busy} />
          </div>
          {pdfs === null || shown === null ? (
            <div className="flex flex-col items-center gap-2 py-10 text-[13px] text-[var(--muted)]"><Loader2 className="animate-spin text-[var(--accent-strong)]" size={24} /> Loading your PDFs…</div>
          ) : shown.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-[16px] border border-dashed border-[var(--border-strong)] px-6 py-9 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl" style={{ background: `${KIND_COLOR.pdf}1a`, color: KIND_COLOR.pdf }}>
                {q ? <Search size={22} /> : <FolderOpen size={22} />}
              </span>
              <div className="text-[14.5px] font-semibold">{q ? "No matching PDFs" : "No PDFs yet"}</div>
              <p className="max-w-xs text-[13px] text-[var(--muted)]">{q ? `Nothing called "${query.trim()}". Try another name.` : "Open a PDF or image from this computer."}</p>
            </div>
          ) : (
            <ul className="scroll-thin max-h-[46dvh] space-y-0.5 overflow-y-auto">
              {shown.map((f) => (
                <li key={f.id}>
                  <button onClick={() => { setBusy(true); void signDoc(f.id); }} disabled={busy}
                    className="group flex min-h-16 w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition-colors hover:bg-[var(--hover)] disabled:opacity-60">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[11px]" style={{ background: `${KIND_COLOR.pdf}1a`, color: KIND_COLOR.pdf }}>
                      <FileType2 size={19} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] font-medium">{f.title}</span>
                      <span className="block text-[12px] text-[var(--muted)]">Edited {editedAgo(f.updatedAt)} · {fileSize(f.size)}</span>
                    </span>
                    <span className="shrink-0 text-[12px] font-semibold text-[var(--accent-strong)] opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">Sign</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="border-t border-[var(--border)] pt-3">
            {signError && <p role="alert" className="mb-2 text-sm text-[var(--danger)]">{signError}</p>}
            <Button variant="outline" className="w-full justify-center" onClick={() => fileInput.current?.click()} disabled={busy}>
              {busy ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />} From this computer
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
