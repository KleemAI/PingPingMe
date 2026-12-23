"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { RotateCw, X, ZoomIn, ZoomOut } from "lucide-react";
import { PHOTO_EDGE, PHOTO_QUALITY } from "@/mobile/src/shared/productPhotos";

// Native modal focus and Escape handling also work inside the catalog's edit dialog.
export function PhotoDialog({ title, close, children, fullscreen = false, step }: {
  title: string; close: () => void; children: ReactNode; fullscreen?: boolean; step?: (delta: number) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return createPortal(
    <dialog ref={ref} role="dialog" aria-label={title} onCancel={(e) => { e.preventDefault(); close(); }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (step && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
          e.preventDefault();
          step(e.key === "ArrowRight" ? 1 : -1);
        }
      }}
      className={`m-auto overflow-y-auto overscroll-contain p-0 backdrop:bg-black/65 backdrop:backdrop-blur-sm ${fullscreen
        ? "h-dvh max-h-none w-screen max-w-none bg-[#0c1019] text-white"
        : "max-h-[94dvh] w-[min(94vw,440px)] rounded-3xl bg-[var(--panel-solid)] text-[var(--text)]"}`}>
      <div className={fullscreen ? "flex h-full flex-col gap-3 p-4" : "space-y-4 p-5"}>
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-[16px] font-semibold" aria-live="polite">{title}</h2>
          <button type="button" aria-label="Close preview" onClick={close} className={`grid size-11 place-items-center rounded-full transition ${fullscreen ? "bg-white/10 hover:bg-white/20" : "bg-[var(--panel-2)] hover:brightness-95"}`}>
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </dialog>, document.body,
  );
}

const center = { x: 0, y: 0 };
const clamp = (value: number) => Math.max(-1, Math.min(1, value));

export function PhotoCrop({ file, close, apply }: { file: File; close: () => void; apply: (result: File) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [image, setImage] = useState<HTMLImageElement>();
  const [zoom, setZoom] = useState(1);
  const [turns, setTurns] = useState(0);
  const [pan, setPan] = useState(center);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const drag = useRef<{ x: number; y: number; origin: typeof center } | null>(null);
  useEffect(() => {
    const src = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => setImage(img);
    img.onerror = () => setError("Couldn’t open this photo.");
    img.src = src;
    return () => { img.onload = img.onerror = null; URL.revokeObjectURL(src); };
  }, [file]);

  const w = image?.naturalWidth ?? 1;
  const h = image?.naturalHeight ?? 1;
  const side = Math.min(w, h) / zoom;
  const travelX = ((turns % 2 ? h : w) / side - 1) / 2;
  const travelY = ((turns % 2 ? w : h) / side - 1) / 2;
  // Preview and final export share the same transform. Only encode on Apply.
  function draw(target: HTMLCanvasElement, size: number) {
    const ctx = target.getContext("2d");
    if (!ctx || !image) return false;
    target.width = target.height = size;
    ctx.imageSmoothingQuality = "high";
    ctx.translate(size * (0.5 + pan.x * travelX), size * (0.5 + pan.y * travelY));
    ctx.rotate(turns * Math.PI / 2);
    ctx.scale(size / side, size / side);
    ctx.drawImage(image, -w / 2, -h / 2);
    return true;
  }
  useEffect(() => { if (canvas.current && image) draw(canvas.current, 760); });
  const save = async () => {
    setSaving(true);
    try {
      const out = document.createElement("canvas");
      if (!draw(out, Math.max(1, Math.min(PHOTO_EDGE, Math.round(side))))) throw new Error();
      const type = file.type === "image/jpeg" ? "image/jpeg" : "image/png";
      const blob = await new Promise<Blob | null>((done) => out.toBlob(done, type, PHOTO_QUALITY));
      if (!blob) throw new Error();
      apply(new File([blob], file.name, { type }));
    } catch {
      setError("Couldn’t save the crop. Try again.");
      setSaving(false);
    }
  };
  return (
    <PhotoDialog title="Crop photo" close={close}>
      <div className="relative mx-auto w-full max-w-[48dvh] overflow-hidden rounded-2xl bg-[var(--panel-2)]">
        <canvas ref={canvas} tabIndex={0} aria-label="Position photo with the arrow keys" width={760} height={760}
          className="block aspect-square w-full touch-none cursor-grab active:cursor-grabbing"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { x: e.clientX, y: e.clientY, origin: pan };
          }}
          onLostPointerCapture={() => { drag.current = null; }}
          onPointerMove={(e) => {
            const start = drag.current;
            if (!start || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
            const width = e.currentTarget.clientWidth;
            setPan({
              x: travelX ? clamp(start.origin.x + (e.clientX - start.x) / (width * travelX)) : 0,
              y: travelY ? clamp(start.origin.y + (e.clientY - start.y) / (width * travelY)) : 0,
            });
          }}
          onKeyDown={(e) => {
            if (!e.key.startsWith("Arrow")) return;
            e.preventDefault();
            setPan({ x: clamp(pan.x + (e.key === "ArrowRight" ? 0.05 : e.key === "ArrowLeft" ? -0.05 : 0)),
              y: clamp(pan.y + (e.key === "ArrowDown" ? 0.05 : e.key === "ArrowUp" ? -0.05 : 0)) });
          }} />
        <div className="pointer-events-none absolute inset-x-1/3 inset-y-0 border-x border-white/50" />
        <div className="pointer-events-none absolute inset-x-0 inset-y-1/3 border-y border-white/50" />
      </div>
      <p className="text-center text-[13px] text-[var(--muted)]">Drag to position or use the arrow keys.</p>
      <div className="flex items-center gap-3">
        <ZoomOut size={18} /><input aria-label="Zoom" type="range" min="1" max="5" step="0.05" value={zoom} onChange={(e) => setZoom(Number(e.target.value))} className="min-w-0 flex-1 accent-[var(--accent)]" /><ZoomIn size={18} />
        <button type="button" aria-label="Rotate photo" onClick={() => { setTurns((turns + 1) % 4); setPan(center); }} className="grid size-11 place-items-center rounded-xl bg-[var(--panel-2)]"><RotateCw size={18} /></button>
      </div>
      {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={close} className="h-11 flex-1 rounded-xl bg-[var(--panel-2)] text-sm font-semibold">Cancel</button>
        <button type="button" disabled={saving || !image} onClick={save} className="h-11 flex-1 rounded-xl bg-[var(--accent)] text-sm font-semibold text-white disabled:opacity-50">Apply crop</button>
      </div>
    </PhotoDialog>
  );
}
