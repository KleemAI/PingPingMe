"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { AlertTriangle, ArrowLeft, Check, CloudOff, CloudUpload, Download, Eye, FileWarning, Loader2, PenLine, Play, Search } from "lucide-react";
import { useStore } from "@/lib/client/store";
import { EXPORT_AS, exportPath, hasUnsaved, makeSaver, OfficeError, type OfficeDocInfo, OFFICE_TITLE_MAX, officeCall, openFile, pdfFileId, UNTITLED, type OfficeDoc, type SaveState } from "@/lib/office";
import { noteEditorHtml, type EditorTheme } from "@/lib/noteEditorHtml";
import { firstLineOf } from "@/lib/noteText";
import { deckJson, findInDeck, findRegex, parseDeck, replaceInDeck, type Deck } from "@/lib/slides";
import { FindReplaceBar, type FindOptions } from "@/components/FindReplace";
import { OfficeTip } from "@/components/OfficeTip";
import { ask } from "@/components/Confirm";
import { SlidesEditor, SlidesPlayer } from "@/components/OfficeSlides";
import { Button, Empty, Field, Modal, inputCls } from "@/components/ui";

const api = (path: string, init?: RequestInit) => fetch(path, init);
type PageMsg = { type: string; html?: string; snapshot?: unknown; message?: string; count?: number; at?: number; replace?: boolean };
type EditorWindow = Window & { cmd?: (m: Record<string, unknown>) => void };

/** the editor page's colours, from the app's theme */
function themeNow(): EditorTheme {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return {
    bg: v("--panel-solid", "#ffffff"), text: v("--text", "#0b0d10"), muted: v("--muted", "#5f6b76"), accent: v("--accent", "#2f7fe0"),
    accentSoft: v("--accent-soft", "rgba(47,127,224,.1)"), accentStrong: v("--accent-strong", "#1f6fd1"), border: v("--border-strong", "rgba(15,23,42,.16)"),
    card2: v("--bg-app", "#f3f5f8"),
  };
}

/**
 * One Office file. Document: the same rich text editor as on the phone (an iframe) · spreadsheet: the Univer editor
 * (/office-editor/sheet.html) · presentation: the slide editor and full-screen show · PDF: the browser's own viewer.
 * Every change is saved on the server; a copy changed elsewhere in the meantime is never overwritten.
 */
export default function OfficeFilePage() {
  const { id } = useParams<{ id: string }>();
  const { toast, upload } = useStore();
  const router = useRouter();
  const [doc, setDoc] = useState<OfficeDoc | null>(null);
  const [deck, setDeck] = useState<Deck | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [save, setSave] = useState<SaveState>("saved");
  const [title, setTitle] = useState("");
  // ?name=… (from the Office list / Scanner): show the file's name while it's still loading
  useEffect(() => {
    const n = new URLSearchParams(window.location.search).get("name");
    if (n) setTitle((t) => t || n.slice(0, OFFICE_TITLE_MAX));
  }, []);
  const [link, setLink] = useState<{ url: string; text: string } | null>(null);
  const [playing, setPlaying] = useState(false);
  // Find & replace (documents and presentations; a spreadsheet has its own, Ctrl+F in the sheet)
  const [find, setFind] = useState<{ replace: boolean; n: number } | null>(null);
  const [found, setFound] = useState({ count: 0, at: -1 });
  const [lastReplaced, setLastReplaced] = useState<number | null>(null);
  const [undoDeck, setUndoDeck] = useState<Deck | null>(null);
  const [docUndo, setDocUndo] = useState(false);
  const [search, setSearch] = useState<FindOptions>({ query: "", matchCase: false, wholeWord: false });
  const [jump, setJump] = useState<{ slide: number; n: number } | undefined>(undefined);
  const frame = useRef<HTMLIFrameElement>(null);
  const photo = useRef<HTMLInputElement>(null);
  const autoTitle = useRef(false);
  /** opened from Scanner → "Sign a PDF" (?sign=1): a PDF starts in edit mode with the signature sheet open (once) */
  const signTool = useRef(false);
  const saver = useMemo(() => (doc ? makeSaver(api, doc.id, setSave, 400, doc.updatedAt) : null), [doc?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    openFile(api, id).then((d) => {
      if (d.kind === "slides") setDeck(parseDeck(d.content));
      if (d.kind === "pdf" && new URLSearchParams(window.location.search).get("sign") === "1") { signTool.current = true; setPdfEdit(true); }
      setDoc(d);
      setTitle(d.title);
      autoTitle.current = (d.kind === "doc" || d.kind === "slides") && d.title === UNTITLED[d.kind];
    }).catch((e) => setFailed(e instanceof Error ? e.message : "Couldn't open it"));
  }, [id]);
  // leaving the page: the last change goes to the server at once
  useEffect(() => () => { void saver?.flush(); }, [saver]);
  // closing / reloading the tab with a change not saved yet: the browser asks first
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (hasUnsaved() || save === "saving" || save === "error" || pdfDirtyRef.current) { void saver?.flush(); e.preventDefault(); }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [save, saver]);

  // the app's light / dark switch: a spreadsheet / PDF page switches in place; a document's page is built again in the
  // new colours with its latest text (saved first)
  const [themeKey, setThemeKey] = useState(0);
  const lastHtml = useRef<string | null>(null);
  useEffect(() => {
    let dark = document.documentElement.classList.contains("dark");
    const obs = new MutationObserver(() => {
      const now = document.documentElement.classList.contains("dark");
      if (now === dark) return;
      dark = now;
      frame.current?.contentWindow?.postMessage(JSON.stringify({ office: "theme", dark: now }), "*");
      void saver?.flush();
      setThemeKey((k) => k + 1);
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => obs.disconnect();
  }, [saver]);

  // a document: the page is built with the file in it (again when the theme changes)
  const srcDoc = useMemo(() => (doc?.kind === "doc" ? noteEditorHtml(themeNow(), {
    editable: true, placeholder: "Start writing…", html: lastHtml.current ?? doc.content, fileBase: "/api/v1/files/{id}",
  }) : undefined), [doc?.id, themeKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = (m: Record<string, unknown>) => (frame.current?.contentWindow as EditorWindow | null)?.cmd?.(m);

  useEffect(() => {
    if (!doc || !saver || (doc.kind !== "doc" && doc.kind !== "sheet")) return;
    const on = (ev: MessageEvent) => {
      if (ev.source !== frame.current?.contentWindow || typeof ev.data !== "string") return;
      let m: PageMsg;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (doc.kind === "sheet") {
        if (m.type === "ready") {
          let snapshot: unknown = null;
          try { snapshot = doc.content ? JSON.parse(doc.content) : null; } catch { /* a broken copy opens empty */ }
          frame.current?.contentWindow?.postMessage(JSON.stringify({
            office: "load", snapshot: snapshot ?? { name: doc.title }, editable: true, dark: document.documentElement.classList.contains("dark"),
          }), "*");
        } else if (m.type === "change") saver.change(JSON.stringify(m.snapshot));
        else if (m.type === "error") toast(`The spreadsheet editor hit a problem: ${m.message ?? ""}`, "error");
        return;
      }
      if (m.type === "change" && typeof m.html === "string") {
        const html = m.html;
        lastHtml.current = html;
        // a document still called "Untitled document" takes its first line as its name (like a notes app)
        const name = autoTitle.current ? firstLineOf(html).slice(0, OFFICE_TITLE_MAX) || UNTITLED.doc : undefined;
        if (name) setTitle(name);
        saver.change(html, name);
      } else if (m.type === "found") setFound({ count: m.count ?? 0, at: m.at ?? -1 });
      else if (m.type === "replaced") { setLastReplaced(m.count ?? 0); setDocUndo((m.count ?? 0) > 0); }
      else if (m.type === "findKey") setFind((f) => ({ replace: !!m.replace || !!f?.replace, n: (f?.n ?? 0) + 1 }));
      else if (m.type === "photo") photo.current?.click();
      else if (m.type === "link") setLink({ url: "", text: "" });
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [doc, saver, toast]);

  // Ctrl+F / Ctrl+H on the page (inside the document the editor passes the keys on)
  useEffect(() => {
    if (doc?.kind !== "doc" && doc?.kind !== "slides") return;
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key === "f" || e.key === "h")) {
        e.preventDefault();
        setFind((f) => ({ replace: e.key === "h" || !!f?.replace, n: (f?.n ?? 0) + 1 }));
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [doc?.kind]);

  // presentations: the matches are worked out here
  const deckHits = useMemo(() => (doc?.kind === "slides" && deck ? findInDeck(deck, findRegex(search.query, search.matchCase, search.wholeWord)) : []), [doc?.kind, deck, search]);
  useEffect(() => {
    if (doc?.kind !== "slides") return;
    setFound((f) => {
      const at = deckHits.length ? Math.min(Math.max(f.at, 0), deckHits.length - 1) : -1;
      if (at >= 0) setJump((j) => (j?.slide === deckHits[at].slide ? j : { slide: deckHits[at].slide, n: (j?.n ?? 0) + 1 }));
      return { count: deckHits.length, at };
    });
  }, [deckHits, doc?.kind]);

  const findActions = {
    onFind: (o: FindOptions) => {
      setSearch(o);
      setLastReplaced(null);
      if (doc?.kind === "doc") send({ type: "find", query: o.query, matchCase: o.matchCase, wholeWord: o.wholeWord });
      else setFound((f) => ({ ...f, at: 0 }));
    },
    onStep: (dir: 1 | -1) => {
      if (doc?.kind === "doc") { send({ type: "findStep", dir }); return; }
      if (!deckHits.length) return;
      const at = (found.at + dir + deckHits.length) % deckHits.length;
      setFound({ count: deckHits.length, at });
      setJump((j) => ({ slide: deckHits[at].slide, n: (j?.n ?? 0) + 1 }));
    },
    onReplace: (w: string) => {
      if (doc?.kind === "doc") { send({ type: "replaceOne", with: w }); return; }
      if (!deck || found.at < 0 || !deckHits[found.at]) return;
      const r = replaceInDeck(deck, findRegex(search.query, search.matchCase, search.wholeWord), w, deckHits[found.at]);
      setUndoDeck(deck);
      changeDeck(r.deck);
      setLastReplaced(r.count);
    },
    onReplaceAll: (w: string) => {
      if (doc?.kind === "doc") { send({ type: "replaceAll", with: w }); return; }
      if (!deck) return;
      const r = replaceInDeck(deck, findRegex(search.query, search.matchCase, search.wholeWord), w);
      if (r.count) { setUndoDeck(deck); changeDeck(r.deck); }
      setLastReplaced(r.count);
    },
    onUndo: () => {
      if (doc?.kind === "doc") { send({ type: "replaceUndo" }); setDocUndo(false); }
      else if (undoDeck) { changeDeck(undoDeck); setUndoDeck(null); }
      setLastReplaced(null);
    },
    onClose: () => { setFind(null); setLastReplaced(null); },
  };

  const changeDeck = (d: Deck) => {
    setDeck(d);
    // a presentation still called "Untitled presentation" takes the first slide's title as its name
    const name = autoTitle.current ? d.slides[0]?.title.trim().slice(0, OFFICE_TITLE_MAX) || UNTITLED.slides : undefined;
    if (name) setTitle(name);
    saver?.change(deckJson(d), name);
  };

  const rename = async () => {
    const t = title.trim().replace(/\s+/g, " ");
    if (!doc || !t) { setTitle(doc?.title ?? ""); return; }
    if (t === doc.title) return;
    autoTitle.current = false;
    saver?.forgetTitle(); // a name from the first line still waiting to be saved must not undo this
    try {
      await officeCall(api, `/${doc.id}`, { method: "PUT", body: { title: t } });
      setDoc({ ...doc, title: t });
    } catch (e) { toast(e instanceof Error ? e.message : "Couldn't rename it", "error"); setTitle(doc.title); }
  };

  // PDF editing (the Office PDF page in an iframe): Save there gives the new PDF, which takes the old one's place
  const [pdfEdit, setPdfEdit] = useState(false);
  const [pdfDirty, setPdfDirty] = useState(false);
  const pdfDirtyRef = useRef(false);
  pdfDirtyRef.current = pdfEdit && pdfDirty;
  useEffect(() => {
    if (doc?.kind !== "pdf" || !pdfEdit) return;
    const fid = pdfFileId(doc.content);
    const on = async (ev: MessageEvent) => {
      if (ev.source !== frame.current?.contentWindow || typeof ev.data !== "string") return;
      let m: { type: string; b64?: string; dirty?: boolean; message?: string };
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.type === "ready") {
        const sign = signTool.current;
        signTool.current = false;
        frame.current?.contentWindow?.postMessage(JSON.stringify({ office: "load", url: `/api/v1/files/${fid}`, editable: true, startEditing: true, dark: document.documentElement.classList.contains("dark"), ...(sign ? { tool: "sign" } : {}) }), "*");
      } else if (m.type === "dirty") setPdfDirty(!!m.dirty);
      else if (m.type === "error") toast(m.message ?? "Something went wrong with this PDF", "error");
      else if (m.type === "saved" && m.b64) {
        setSave("saving");
        try {
          const bin = atob(m.b64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          const up = await upload(new File([bytes], `${title || doc.title}.pdf`, { type: "application/pdf" }));
          const r = await officeCall<OfficeDocInfo>(api, `/${doc.id}/pdf`, { body: { fileId: up.id, base: doc.updatedAt } });
          setDoc({ ...doc, content: JSON.stringify({ fileId: up.id, size: r.size }), updatedAt: r.updatedAt, size: r.size });
          setSave("saved");
          setPdfDirty(false);
          setPdfEdit(false);
          toast("PDF saved");
        } catch (e) {
          setSave(e instanceof OfficeError && e.status === 409 ? "conflict" : "error");
          frame.current?.contentWindow?.postMessage(JSON.stringify({ office: "saveResult", ok: false }), "*");
          toast(e instanceof Error ? e.message : "Couldn't save the PDF", "error");
        }
      }
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [doc, pdfEdit, title, toast, upload]);

  // Download as Word / Excel / PowerPoint / PDF: the latest changes are saved first
  const [downloading, setDownloading] = useState(false);
  const download = async () => {
    if (!doc) return;
    setDownloading(true);
    try {
      if (doc.kind === "sheet") frame.current?.contentWindow?.postMessage(JSON.stringify({ office: "flush" }), "*");
      await new Promise((r) => setTimeout(r, 150));
      await saver?.flush();
      if (saver && !saver.ok() && !(await ask({ title: "Your latest changes aren't saved", message: "The download will have the last saved copy. Download anyway?", ok: "Download" }))) return;
      const a = document.createElement("a");
      a.href = exportPath(doc.id);
      a.download = `${title || doc.title}.${EXPORT_AS[doc.kind].ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } finally { setTimeout(() => setDownloading(false), 800); }
  };

  const addPhoto = async (file?: File) => {
    if (!file) return;
    try { send({ type: "image", id: (await upload(file)).id }); } catch { /* upload() already said why */ }
  };

  const editable = !!doc;
  const pdf = doc?.kind === "pdf" ? pdfFileId(doc.content) : null;
  // on narrow screens only the icon shows (the words have a tooltip), so the file's name keeps its room
  const statusText = save === "saving" ? "Saving…" : save === "error" ? "Not saved — retries with your next change" : save === "conflict" ? "Changed on another device — reload to get it" : "Saved";
  const status = <>{save === "saving" ? <CloudUpload size={15} /> : save === "error" ? <CloudOff size={15} className="text-[var(--danger)]" /> : save === "conflict" ? <AlertTriangle size={15} className="text-[var(--danger)]" /> : <Check size={15} />}<span className="hidden sm:inline">{statusText}</span></>;

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2 md:px-5">
        <Link href="/office" aria-label="Back to Office" className="rounded-full p-1.5 text-[var(--muted)] hover:bg-[var(--hover)]"
          onClick={async (e) => {
            // PDF edits not saved yet: ask before leaving
            if (!pdfDirtyRef.current) return;
            e.preventDefault();
            if (await ask({ title: "Leave without saving?", message: "Your changes to this PDF will be lost. Click Save in the PDF first to keep them.", ok: "Leave", danger: true })) { pdfDirtyRef.current = false; router.push("/office"); }
          }}><ArrowLeft size={19} /></Link>
        <input aria-label="Name" value={title} placeholder={doc ? undefined : "Opening…"} maxLength={OFFICE_TITLE_MAX} disabled={!doc}
          onChange={(e) => { autoTitle.current = false; setTitle(e.target.value); }}
          onBlur={rename} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { setTitle(doc?.title ?? ""); e.currentTarget.blur(); } }}
          className="min-w-0 flex-1 rounded-lg bg-transparent px-2 py-1 text-[16px] font-semibold outline-none hover:bg-[var(--hover)] focus:bg-[var(--input)]" />
        {editable && <span title={statusText} className="flex shrink-0 items-center gap-1.5 text-[12.5px] text-[var(--muted)]">{status}</span>}
        {(doc?.kind === "doc" || doc?.kind === "slides") && (
          <button onClick={() => setFind((f) => (f ? null : { replace: true, n: 1 }))} title="Find & replace (Ctrl+H)" aria-label="Find and replace"
            className={`rounded-full p-1.5 ${find ? "bg-[var(--accent-soft)] text-[var(--accent-strong)]" : "text-[var(--muted)] hover:bg-[var(--hover)]"}`}><Search size={18} /></button>
        )}
        {doc?.kind === "slides" && deck && <Button size="sm" onClick={() => setPlaying(true)}><Play size={15} /> Play</Button>}
        {doc?.kind === "pdf" && pdf && (
          <Button size="sm" variant={pdfEdit ? "outline" : "primary"} onClick={async () => {
            if (pdfEdit && pdfDirty && !(await ask({ title: "Stop editing without saving?", message: "Your changes to this PDF will be lost.", ok: "Discard", danger: true }))) return;
            setPdfEdit((v) => !v); setPdfDirty(false);
          }} aria-label={pdfEdit ? "Back to viewer" : "Edit PDF"}>{pdfEdit ? <><Eye size={15} /><span className="hidden sm:inline">Back to viewer</span></> : <><PenLine size={15} /><span className="hidden sm:inline">Edit PDF</span></>}</Button>
        )}
        {doc && (
          <button onClick={download} disabled={downloading} title={`Download as ${EXPORT_AS[doc.kind].app} (.${EXPORT_AS[doc.kind].ext})`}
            className="inline-flex h-8 items-center gap-1.5 rounded-xl px-3 text-[13px] font-semibold text-[var(--muted)] hover:bg-[var(--hover)] disabled:opacity-50">
            {downloading ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />} <span className="hidden sm:inline">.{EXPORT_AS[doc.kind].ext}</span>
          </button>
        )}
      </div>
      {doc && <OfficeTip kind={doc.kind} />}
      {find && (doc?.kind === "doc" || doc?.kind === "slides") && (
        <FindReplaceBar key={doc.id} replace={find.replace} count={found.count} at={found.at} lastReplaced={lastReplaced}
          canUndo={doc.kind === "doc" ? docUndo : !!undoDeck} {...findActions} />
      )}
      <div className="relative min-h-0 flex-1">
        {failed ? <Empty icon={FileWarning} title="Couldn't open it" text={failed} /> : !doc ? (
          <div className="flex justify-center py-16"><Loader2 className="animate-spin text-[var(--accent-strong)]" size={28} /></div>
        ) : doc.kind === "sheet" ? (
          <iframe ref={frame} src="/office-editor/sheet.html" title="Spreadsheet" className="absolute inset-0 h-full w-full border-0 bg-[var(--panel-solid)]" />
        ) : doc.kind === "doc" ? (
          <iframe ref={frame} srcDoc={srcDoc} title="Document" className="absolute inset-0 h-full w-full border-0 bg-[var(--panel-solid)]" />
        ) : doc.kind === "pdf" ? (
          !pdf ? <Empty icon={FileWarning} title="This PDF is missing" />
            // Edit: the Office PDF page (draw, highlight, text, white-out, rotate / delete pages) · otherwise the browser's own viewer
            : pdfEdit ? <iframe key={`edit-${pdf}`} ref={frame} src="/office-editor/pdf.html" title={`Edit ${doc.title}`} className="absolute inset-0 h-full w-full border-0 bg-[var(--bg-app)]" />
            : <iframe key={pdf} src={`/api/v1/files/${pdf}`} title={doc.title} className="absolute inset-0 h-full w-full border-0 bg-[var(--bg-app)]" />
        ) : deck ? (
          <div className="absolute inset-0"><SlidesEditor deck={deck} onChange={changeDeck} upload={async (f) => (await upload(f)).id} jump={jump} /></div>
        ) : null}
      </div>
      {playing && deck && <SlidesPlayer deck={deck} onClose={() => setPlaying(false)} />}
      <input ref={photo} type="file" accept="image/*" hidden onChange={(e) => { void addPhoto(e.target.files?.[0]); e.target.value = ""; }} />

      <Modal open={!!link} onClose={() => setLink(null)} title="Add link">
        {link && (
          <form className="space-y-4" onSubmit={(e) => {
            e.preventDefault();
            const u = link.url.trim();
            if (!u) return;
            send({ type: "link", value: /^(https?:\/\/|mailto:|tel:)/i.test(u) ? u : `https://${u}`, text: link.text.trim() || undefined });
            setLink(null);
          }}>
            <Field label="Link"><input autoFocus className={inputCls} value={link.url} placeholder="example.com" onChange={(e) => setLink({ ...link, url: e.target.value })} /></Field>
            <Field label="Text to show (optional)"><input className={inputCls} value={link.text} onChange={(e) => setLink({ ...link, text: e.target.value })} /></Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setLink(null)}>Cancel</Button>
              <Button type="submit" disabled={!link.url.trim()}>Add link</Button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
