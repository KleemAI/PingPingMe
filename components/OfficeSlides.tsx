"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Copy, ImagePlus, ImageOff, Loader2, Plus, Trash2, X } from "lucide-react";
import { MAX_SLIDES, moveSlide, newSlide, points, SLIDE_BODY_MAX, SLIDE_TITLE_MAX, THEMES, type Deck, type Slide, type SlideLayout } from "@/lib/slides";
import { inputCls } from "@/components/ui";

const fileUrl = (id: string) => `/api/v1/files/${id}`;

/**
 * One slide (16:9). Sizes are in container-query units (cqw), so a thumbnail and the full-screen show look the same.
 */
export function SlideView({ slide, className = "" }: { slide: Slide; className?: string }) {
  const th = THEMES[slide.theme] ?? THEMES[0];
  const list = points(slide);
  return (
    <div className={`@container relative aspect-video w-full overflow-hidden ${className}`} style={{ background: th.bg, color: th.text, containerType: "inline-size" }}>
      {slide.layout === "title" ? (
        <div className="flex h-full flex-col items-center justify-center text-center" style={{ padding: "6cqw", gap: "2cqw" }}>
          {slide.image && <img src={fileUrl(slide.image)} alt="" className="object-contain" style={{ maxHeight: "30%", maxWidth: "40%" }} />}
          <div className="font-extrabold break-words" style={{ fontSize: "7.2cqw", lineHeight: 1.15 }}>{slide.title || "Title"}</div>
          {!!list.length && <div className="rounded" style={{ width: "12cqw", height: "0.6cqw", background: th.accent }} />}
          {!!list.length && <div style={{ fontSize: "3.6cqw", opacity: 0.9 }}>{list.join(" · ")}</div>}
        </div>
      ) : (
        <div className="flex h-full flex-col" style={{ padding: "6cqw" }}>
          <div className="font-extrabold break-words" style={{ fontSize: "5.2cqw", lineHeight: 1.15 }}>{slide.title || "Title"}</div>
          <div className="rounded" style={{ width: "8cqw", height: "0.5cqw", background: th.accent, margin: "1.2cqw 0 2cqw" }} />
          <div className="flex min-h-0 flex-1" style={{ gap: "3.6cqw" }}>
            <ul className="min-w-0 flex-1" style={{ fontSize: "3.4cqw", lineHeight: 1.35 }}>
              {list.slice(0, 8).map((p, i) => (
                <li key={i} className="flex" style={{ gap: "1.5cqw", marginBottom: "0.8cqw" }}><span className="font-extrabold" style={{ color: th.accent }}>•</span><span className="break-words">{p}</span></li>
              ))}
            </ul>
            {slide.image && <img src={fileUrl(slide.image)} alt="" className="h-full w-[40%] object-contain" />}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * The presentation editor (web): all slides on the left, the slide and its fields on the right. Every change goes to
 * onChange (which saves it).
 */
export function SlidesEditor({ deck, onChange, upload, jump }: {
  deck: Deck; onChange: (d: Deck) => void; upload: (f: File) => Promise<string>;
  /** show this slide (Find moves to the slide of the current match; `n` changes each time) */
  jump?: { slide: number; n: number };
}) {
  const [at, setAt] = useState(0);
  useEffect(() => { if (jump) setAt(jump.slide); }, [jump]);
  const [busyPhoto, setBusyPhoto] = useState(false);
  const photo = useRef<HTMLInputElement>(null);
  const i = Math.min(at, deck.slides.length - 1);
  const s = deck.slides[i];
  const set = (patch: Partial<Slide>) => onChange({ ...deck, slides: deck.slides.map((x, n) => (n === i ? { ...x, ...patch } : x)) });
  const insert = (slide: Slide) => {
    if (deck.slides.length >= MAX_SLIDES) return;
    const slides = [...deck.slides];
    slides.splice(i + 1, 0, slide);
    onChange({ ...deck, slides });
    setAt(i + 1);
  };
  const remove = () => {
    if (deck.slides.length <= 1) { onChange({ ...deck, slides: [newSlide("title", s.theme)] }); return; }
    onChange({ ...deck, slides: deck.slides.filter((_, n) => n !== i) });
    setAt(Math.max(0, i - 1));
  };
  const move = (to: number) => { if (to < 0 || to >= deck.slides.length) return; onChange(moveSlide(deck, i, to)); setAt(to); };
  const addPhoto = async (f?: File) => {
    if (!f) return;
    setBusyPhoto(true);
    try { set({ image: await upload(f) }); } catch { /* upload() already said why */ } finally { setBusyPhoto(false); }
  };

  const tool = "inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[13px] text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--text)] disabled:opacity-40 disabled:hover:bg-transparent";
  const layoutBtn = (l: SlideLayout, label: string) => (
    <button onClick={() => set({ layout: l })} className={`rounded-full border px-3.5 py-1.5 text-[13px] ${s.layout === l ? "border-[var(--accent)] bg-[var(--accent-soft)] font-semibold text-[var(--accent-strong)]" : "border-[var(--border-strong)]"}`}>{label}</button>
  );

  return (
    <div className="flex h-full min-h-0 flex-col md:flex-row">
      <aside className="scroll-thin flex shrink-0 gap-2 overflow-auto border-b border-[var(--border)] p-3 md:w-52 md:flex-col md:border-r md:border-b-0">
        {deck.slides.map((x, n) => (
          <button key={x.id} onClick={() => setAt(n)} aria-label={`Slide ${n + 1}`} className="flex shrink-0 items-start gap-1.5 text-left">
            <span className="w-4 pt-1 text-right text-[11px] text-[var(--muted)]">{n + 1}</span>
            <span className={`block w-32 overflow-hidden rounded-md border-2 md:w-40 ${n === i ? "border-[var(--accent)]" : "border-[var(--border)]"}`}><SlideView slide={x} /></span>
          </button>
        ))}
        {deck.slides.length < MAX_SLIDES && (
          <button onClick={() => insert(newSlide("content", s.theme))} className="ml-5 flex aspect-video w-32 shrink-0 items-center justify-center rounded-md border-2 border-dashed border-[var(--border-strong)] text-[var(--muted)] hover:text-[var(--text)] md:w-40" aria-label="Add slide">
            <Plus size={22} />
          </button>
        )}
      </aside>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto p-4 md:p-6">
        <div className="mx-auto max-w-3xl space-y-4">
          <div className="overflow-hidden rounded-xl border border-[var(--border)] shadow-sm"><SlideView slide={s} /></div>
          <div className="flex flex-wrap items-center gap-1">
            <button className={tool} onClick={() => move(i - 1)} disabled={i === 0}><ChevronUp size={16} /> Move up</button>
            <button className={tool} onClick={() => move(i + 1)} disabled={i === deck.slides.length - 1}><ChevronDown size={16} /> Move down</button>
            <button className={tool} onClick={() => insert({ ...newSlide(s.layout, s.theme), title: s.title, body: s.body, image: s.image })} disabled={deck.slides.length >= MAX_SLIDES}><Copy size={15} /> Duplicate</button>
            {s.image
              ? <button className={tool} onClick={() => set({ image: undefined })}><ImageOff size={15} /> Remove photo</button>
              : <button className={tool} onClick={() => photo.current?.click()} disabled={busyPhoto}>{busyPhoto ? <Loader2 size={15} className="animate-spin" /> : <ImagePlus size={15} />} Photo</button>}
            <button className={`${tool} hover:!text-[var(--danger)]`} onClick={remove}><Trash2 size={15} /> Delete slide</button>
          </div>
          <div className="flex gap-2">{layoutBtn("title", "Title slide")}{layoutBtn("content", "Title & points")}</div>
          <input className={`${inputCls} text-[16px] font-semibold`} placeholder="Title" value={s.title} maxLength={SLIDE_TITLE_MAX} onChange={(e) => set({ title: e.target.value })} />
          <textarea className={`${inputCls} min-h-[130px]`} placeholder={s.layout === "title" ? "Subtitle (optional)" : "One point per line"} value={s.body} maxLength={SLIDE_BODY_MAX} onChange={(e) => set({ body: e.target.value })} />
          <div>
            <div className="mb-1.5 text-[12px] font-semibold tracking-wide text-[var(--muted)]">COLOUR</div>
            <div className="flex flex-wrap gap-2.5">
              {THEMES.map((th, n) => (
                <button key={th.name} title={th.name} aria-label={th.name} onClick={() => set({ theme: n })}
                  className={`flex h-9 w-9 items-center justify-center rounded-full ${s.theme === n ? "ring-[3px] ring-[var(--accent)]" : "ring-1 ring-[var(--border-strong)]"}`} style={{ background: th.bg }}>
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: th.accent }} />
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
      <input ref={photo} type="file" accept="image/*" hidden onChange={(e) => { void addPhoto(e.target.files?.[0]); e.target.value = ""; }} />
    </div>
  );
}

/** Full-screen show: → / Space / click for the next slide, ← to go back, Esc to stop. */
export function SlidesPlayer({ deck, onClose }: { deck: Deck; onClose: () => void }) {
  const [n, setN] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const last = deck.slides.length - 1;
  useEffect(() => {
    box.current?.requestFullscreen?.().catch(() => {});
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (["ArrowRight", "ArrowDown", " ", "PageDown", "Enter"].includes(e.key)) { e.preventDefault(); setN((x) => Math.min(last, x + 1)); }
      else if (["ArrowLeft", "ArrowUp", "PageUp", "Backspace"].includes(e.key)) { e.preventDefault(); setN((x) => Math.max(0, x - 1)); }
    };
    const exit = () => { if (!document.fullscreenElement) onClose(); };
    window.addEventListener("keydown", key);
    document.addEventListener("fullscreenchange", exit);
    return () => {
      window.removeEventListener("keydown", key);
      document.removeEventListener("fullscreenchange", exit);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    };
  }, [last, onClose]);
  return (
    <div ref={box} className="fixed inset-0 z-[300] flex items-center justify-center bg-black" onClick={(e) => {
      const r = e.currentTarget.getBoundingClientRect();
      if (e.clientX - r.left < r.width * 0.35) setN((x) => Math.max(0, x - 1)); else if (n < last) setN(n + 1); else onClose();
    }}>
      <div className="w-full max-w-[calc(100dvh*16/9)]"><SlideView slide={deck.slides[Math.min(n, last)]} /></div>
      <button onClick={(e) => { e.stopPropagation(); onClose(); }} aria-label="Stop the show" className="absolute top-4 right-4 rounded-full bg-black/50 p-2 text-white hover:bg-black/70"><X size={22} /></button>
      <span className="absolute bottom-4 rounded-full bg-black/50 px-3 py-1 text-[13px] text-white">{Math.min(n, last) + 1} / {deck.slides.length}</span>
    </div>
  );
}
