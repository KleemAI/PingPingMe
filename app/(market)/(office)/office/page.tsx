"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FileSpreadsheet, FileText, FileType2, FolderOpen, Loader2, MoreVertical, Pencil, Presentation, Sheet, SquarePen, Trash2, Download, FolderInput } from "lucide-react";
import { useStore } from "@/lib/client/store";
import {
  EXPORT_AS, exportPath, fileDate, fileSize, KIND_COLOR, KIND_LABEL, OFFICE_TITLE_MAX, officeCall, openableType, openFile, pdfFileId, settleSaves,
  type OfficeDoc, type OfficeDocInfo, type OfficeKind,
} from "@/lib/office";
import { TEMPLATES, OPEN_LABEL, type Template } from "@/lib/officeTemplates";
import { Button, Empty, Field, Modal, PageHeader, inputCls, useClickAway } from "@/components/ui";
import { ask } from "@/components/Confirm";

const api = (path: string, init?: RequestInit) => fetch(path, init);
type Icon = typeof FileText;
const TILE_ICON: Record<OfficeKind, Icon> = { doc: SquarePen, sheet: Sheet, slides: Presentation, pdf: FileType2 };
const FILE_ICON: Record<OfficeKind, Icon> = { doc: FileText, sheet: FileSpreadsheet, slides: Presentation, pdf: FileType2 };
const TILES: OfficeKind[] = ["doc", "sheet", "slides", "pdf"];
const TILE_HINT: Record<OfficeKind, string> = { doc: "Blank, letter, quotation…", sheet: "Blank, price list, budget…", slides: "Blank, pitch, product…", pdf: "Open a PDF file" };

/**
 * Office home: round buttons to make a Document, Spreadsheet or Presentation, or open a PDF from your computer; your
 * files below (newest change first) with their date and size. The same files as in the phone app; only you see them.
 */
export default function OfficePage() {
  const { toast, upload } = useStore();
  const router = useRouter();
  const [files, setFiles] = useState<OfficeDocInfo[] | null>(null);
  const [busy, setBusy] = useState<OfficeKind | "open" | string | null>(null);
  /** the "New document / spreadsheet / presentation" chooser */
  const [chooser, setChooser] = useState<Exclude<OfficeKind, "pdf"> | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<OfficeDocInfo | null>(null);
  const [name, setName] = useState("");
  const pdfInput = useRef<HTMLInputElement>(null);
  const kindInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      await settleSaves();
      setFiles(await officeCall<OfficeDocInfo[]>(api, ""));
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't load your files", "error");
      setFiles((f) => f ?? []);
    }
  }, [toast]);
  useEffect(() => { void load(); }, [load]);

  // a round button: PDF opens a file; the others ask first — blank, a template, or a file of that kind (like Word)
  const create = (kind: OfficeKind) => {
    if (kind === "pdf") { pdfInput.current?.click(); return; }
    setChooser(kind);
  };

  /** a new file from the chooser: blank or a template */
  const startFrom = async (kind: Exclude<OfficeKind, "pdf">, t: Template) => {
    setBusy(`${kind}:${t.id}`);
    try {
      const content = t.content();
      const doc = await officeCall<OfficeDoc>(api, "", { body: { kind, ...(t.title ? { title: t.title } : {}), ...(content ? { content } : {}) } });
      router.push(`/office/${doc.id}`);
    } catch (e) { toast(e instanceof Error ? e.message : "Couldn't make it", "error"); setBusy(null); }
  };

  /**
   * A file from this computer (Word, Excel, CSV, PowerPoint, PDF, text): uploaded, turned into an Office file on the
   * server, then opened. `only` = the PDF button (PDFs only).
   */
  const openLocal = async (f?: File, only?: OfficeKind) => {
    if (!f) return;
    const t = openableType(f.name, f.type);
    if ("error" in t) { toast(t.error, "error"); return; }
    if (only === "pdf" && t.mime !== "application/pdf") { toast("That isn't a PDF", "error"); return; }
    if (only && only !== "pdf" && !OPEN_LABEL[only].accept.split(",").some((x) => t.name.toLowerCase().endsWith(x))) {
      toast(`Pick a ${OPEN_LABEL[only].accept.replace(/,/g, " or ")} file`, "error"); return;
    }
    setChooser(null);
    setBusy(only ?? "open");
    try {
      const up = await upload(new File([f], t.name, { type: t.mime }));
      router.push(`/office/${(await officeCall<OfficeDoc>(api, "/import", { body: { fileId: up.id } })).id}`);
    } catch (e) { if (e instanceof Error && e.message) toast(e.message, "error"); setBusy(null); }
  };

  const rename = async () => {
    const f = renaming;
    const title = name.trim();
    setRenaming(null);
    if (!f || !title || title === f.title) return;
    setFiles((l) => l?.map((x) => (x.id === f.id ? { ...x, title } : x)) ?? l);
    try { await officeCall(api, `/${f.id}`, { method: "PUT", body: { title } }); }
    catch (e) { toast(e instanceof Error ? e.message : "Couldn't rename it", "error"); }
    void load();
  };

  const remove = async (f: OfficeDocInfo) => {
    if (!(await ask({ title: `Delete “${f.title}”?`, message: "It's gone for good, on the phone too.", ok: "Delete", danger: true }))) return;
    setFiles((l) => l?.filter((x) => x.id !== f.id) ?? l);
    try { await officeCall(api, `/${f.id}`, { method: "DELETE" }); toast("Deleted"); }
    catch (e) { toast(e instanceof Error ? e.message : "Couldn't delete it", "error"); void load(); }
  };

  const download = async (f: OfficeDocInfo) => {
    const a = document.createElement("a");
    a.href = exportPath(f.id);
    a.download = `${f.title}.${EXPORT_AS[f.kind].ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  return (
    <div className="pb-10">
      <PageHeader title="Office" subtitle="Make documents, spreadsheets and presentations, or open your Word, Excel, PowerPoint and PDF files. Everything saves by itself." />

      <div className="space-y-6 px-4 md:px-6">
        <section>
          <h2 className="mb-2.5 text-[12px] font-semibold tracking-wide text-[var(--muted)]">CREATE OR OPEN</h2>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {TILES.map((k) => {
              const Icon = TILE_ICON[k];
              return (
                <button key={k} onClick={() => create(k)} disabled={!!busy}
                  className="glass group flex items-center gap-3.5 rounded-[20px] p-4 text-left transition hover:-translate-y-0.5 hover:shadow-[var(--card-shadow)] disabled:opacity-60">
                  <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-white shadow-md transition group-hover:scale-105"
                    style={{ background: `linear-gradient(145deg, ${KIND_COLOR[k]}cc, ${KIND_COLOR[k]})` }}>
                    {busy === k ? <Loader2 size={22} className="animate-spin" /> : <Icon size={23} />}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[15px] font-semibold">{KIND_LABEL[k]}</span>
                    <span className="block text-[12.5px] leading-snug text-[var(--muted)]">{TILE_HINT[k]}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        <section>
          <h2 className="mb-2.5 text-[12px] font-semibold tracking-wide text-[var(--muted)]">MY FILES{files?.length ? ` · ${files.length}` : ""}</h2>
          {files === null ? (
            <div className="flex justify-center py-16"><Loader2 className="animate-spin text-[var(--accent)]" size={28} /></div>
          ) : files.length === 0 ? (
            <div className="glass rounded-[20px]"><Empty icon={FolderOpen} title="No files yet" text="Pick one of the cards above to make a new file, or to open a Word, Excel, PowerPoint or PDF file from your computer. Only you can see your files." /></div>
          ) : (
            <ul className="glass divide-y divide-[var(--border)] rounded-[20px] p-1.5">
              {files.map((f) => {
                const Icon = FILE_ICON[f.kind];
                return (
                  <li key={f.id} className="group relative flex items-center gap-3.5 rounded-[14px] px-2.5 py-2 hover:bg-[var(--hover)]">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" style={{ background: `${KIND_COLOR[f.kind]}1f`, color: KIND_COLOR[f.kind] }}>
                      <Icon size={20} />
                    </span>
                    <Link href={`/office/${f.id}?name=${encodeURIComponent(f.title)}`} className="min-w-0 flex-1">
                      <div className="truncate text-[14.5px] font-medium">{f.title}</div>
                      <div className="text-[12.5px] text-[var(--muted)]">{KIND_LABEL[f.kind]} · {fileDate(f.updatedAt)} · {fileSize(f.size)}</div>
                    </Link>
                    <RowMenu open={menu === f.id} onOpen={() => setMenu(f.id)} onClose={() => setMenu(null)} title={f.title}
                      onRename={() => { setMenu(null); setName(f.title); setRenaming(f); }}
                      downloadLabel={`Download .${EXPORT_AS[f.kind].ext}`}
                      onDownload={() => { setMenu(null); void download(f); }}
                      onDelete={() => { setMenu(null); void remove(f); }} />
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
      <input ref={pdfInput} type="file" accept="application/pdf,.pdf" hidden onChange={(e) => { void openLocal(e.target.files?.[0], "pdf"); e.target.value = ""; }} />
      <input ref={kindInput} type="file" accept={chooser ? OPEN_LABEL[chooser].accept : ""} hidden onChange={(e) => { void openLocal(e.target.files?.[0], chooser ?? undefined); e.target.value = ""; }} />

      <Modal open={!!chooser} onClose={() => !busy && setChooser(null)} title={chooser ? `New ${KIND_LABEL[chooser].toLowerCase()}` : ""} wide>
        {chooser && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {TEMPLATES[chooser].map((t) => (
                <button key={t.id} onClick={() => startFrom(chooser, t)} disabled={!!busy}
                  className="group flex flex-col overflow-hidden rounded-[14px] border border-[var(--border-strong)] text-left transition hover:border-[var(--accent)] hover:shadow-md disabled:opacity-60">
                  <TemplatePreview kind={chooser} t={t} busy={busy === `${chooser}:${t.id}`} />
                  <span className="px-2.5 pt-2 text-[13.5px] font-semibold">{t.name}</span>
                  <span className="px-2.5 pb-2.5 text-[11.5px] leading-snug text-[var(--muted)]">{t.hint}</span>
                </button>
              ))}
            </div>
            <button onClick={() => kindInput.current?.click()} disabled={!!busy}
              className="flex w-full items-center gap-3 rounded-[14px] border border-dashed border-[var(--border-strong)] px-4 py-3 text-left hover:bg-[var(--hover)] disabled:opacity-60">
              {busy === chooser ? <Loader2 size={20} className="animate-spin text-[var(--accent)]" /> : <FolderInput size={20} className="text-[var(--accent)]" />}
              <span>
                <span className="block text-[14px] font-semibold">{OPEN_LABEL[chooser].label}</span>
                <span className="block text-[12px] text-[var(--muted)]">from your computer ({OPEN_LABEL[chooser].accept.replace(/,/g, ", ")})</span>
              </span>
            </button>
          </div>
        )}
      </Modal>

      <Modal open={!!renaming} onClose={() => setRenaming(null)} title="Rename">
        <form onSubmit={(e) => { e.preventDefault(); void rename(); }} className="space-y-4">
          <Field label="Name">
            <input autoFocus className={inputCls} value={name} maxLength={OFFICE_TITLE_MAX} onChange={(e) => setName(e.target.value)} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setRenaming(null)}>Cancel</Button>
            <Button type="submit" disabled={!name.trim() || name.trim() === renaming?.title}>Rename</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

function RowMenu({ open, onOpen, onClose, onRename, onDownload, downloadLabel, onDelete, title }: {
  open: boolean; onOpen: () => void; onClose: () => void; onRename: () => void; onDownload?: () => void; downloadLabel?: string; onDelete: () => void; title: string;
}) {
  const ref = useClickAway<HTMLDivElement>(open, onClose);
  const item = "flex w-full items-center gap-2.5 px-3.5 py-2 text-left text-[13.5px] hover:bg-[var(--hover)]";
  return (
    <div ref={ref} className="relative">
      <button onClick={open ? onClose : onOpen} aria-label={`Options for ${title}`} className="rounded-full p-1.5 text-[var(--muted)] hover:bg-[var(--active)]"><MoreVertical size={18} /></button>
      {open && (
        <div className="animate-pop absolute right-0 z-20 mt-1 w-44 overflow-hidden rounded-[14px] border border-[var(--border)] bg-[var(--panel-solid)] py-1 shadow-xl">
          <button onClick={onRename} className={item}><Pencil size={15} /> Rename</button>
          {onDownload && <button onClick={onDownload} className={item}><Download size={15} /> {downloadLabel ?? "Download"}</button>}
          <button onClick={onDelete} className={`${item} text-[var(--danger)]`}><Trash2 size={15} /> Delete</button>
        </div>
      )}
    </div>
  );
}

/** a small picture of what a template starts with */
function TemplatePreview({ kind, t, busy }: { kind: Exclude<OfficeKind, "pdf">; t: Template; busy: boolean }) {
  const blank = t.id === "blank";
  return (
    <span className="relative flex h-24 items-center justify-center bg-[var(--bg-app)]">
      {busy ? <Loader2 size={22} className="animate-spin text-[var(--accent)]" /> : kind === "doc" ? (
        <span className="flex h-20 w-16 flex-col gap-1 rounded-sm bg-white p-2 shadow-sm">
          {!blank && <><span className="h-1.5 w-8 rounded-full" style={{ background: KIND_COLOR.doc }} />{[10, 12, 9, 11, 7].map((w, i) => <span key={i} className="h-1 rounded-full bg-slate-300" style={{ width: `${w * 4}px` }} />)}</>}
        </span>
      ) : kind === "sheet" ? (
        <span className="grid h-16 w-24 grid-cols-4 grid-rows-4 overflow-hidden rounded-sm bg-white shadow-sm">
          {Array.from({ length: 16 }, (_, i) => <span key={i} className={`border-r border-b border-slate-200 ${!blank && i < 4 ? "bg-emerald-100" : ""}`} />)}
        </span>
      ) : (
        <span className="flex aspect-video w-24 flex-col items-center justify-center gap-1 rounded-sm shadow-sm" style={{ background: blank ? "#ffffff" : KIND_COLOR.slides }}>
          {!blank && <><span className="h-1.5 w-12 rounded-full bg-white/90" /><span className="h-1 w-8 rounded-full bg-white/60" /></>}
        </span>
      )}
    </span>
  );
}
