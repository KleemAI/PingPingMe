"use client";

/* eslint-disable @next/next/no-img-element -- local file previews and authenticated image URLs */
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Camera, ChevronLeft, ChevronRight, Crop, Expand, Images, LoaderCircle, Plus, Sparkles, Star, Trash2, Undo2 } from "lucide-react";
import { useStore } from "@/lib/client/store";
import { makeCover, PHOTO_LIMIT, productPhotos, uploadPhotos, type PhotoDraft, type PhotoSource } from "@/mobile/src/shared/productPhotos";
import { PhotoCrop, PhotoDialog } from "./ProductPhotoEditor";
import { Modal } from "./ui";

type Photo = PhotoDraft<File>;
const url = (id: string) => `/api/files/${encodeURIComponent(id)}`;
const accept = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const action = "inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-[14px] bg-[var(--panel-2)] px-2 text-[13px] font-semibold transition hover:brightness-95 active:scale-95 dark:hover:brightness-110";

function PhotoArt() {
  return (
    <span aria-hidden className="relative mx-auto mb-2 grid h-[92px] w-[212px] max-w-full place-items-center">
      {[
        ["translate-x-[-50px] translate-y-[5px] -rotate-[16deg]", "#ffd5b1", "#fff2cc", "#fb9c70", "#d95152"],
        ["translate-x-[50px] translate-y-[5px] rotate-[16deg]", "#c4beff", "#fff2ff", "#8977eb", "#5447bd"],
        ["-translate-y-[3px] -rotate-3", "#a3dbff", "#fff", "#4caaf4", "#1760c7"],
      ].map(([pose, sky, sun, far, near]) => (
        <span key={sky} style={{ backgroundColor: sky }}
          className={`absolute h-[66px] w-[69px] overflow-hidden rounded-2xl border-4 border-white shadow-[0_5px_10px_rgba(28,56,116,.18)] dark:border-[#485472] ${pose}`}>
          <span className="absolute left-2.5 top-[9px] size-3.5 rounded-full" style={{ backgroundColor: sun }} />
          <span className="absolute left-3 top-[26px] size-16 rotate-45 rounded-[10px]" style={{ backgroundColor: far }} />
          <span className="absolute -left-[18px] top-[38px] size-[63px] rotate-[40deg] rounded-[11px]" style={{ backgroundColor: near }} />
        </span>
      ))}
      <Sparkles className="absolute right-2 top-0 fill-[#8473e7] text-[#8473e7] dark:fill-violet-300 dark:text-violet-300" size={19} />
      <Sparkles className="absolute bottom-4 left-1 fill-[#61a4f4] text-[#61a4f4]" size={14} />
    </span>
  );
}

function Picture({ photo, className, alt = "" }: { photo: Photo; className: string; alt?: string }) {
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    if (!photo.asset) return;
    const src = URL.createObjectURL(photo.asset);
    if (ref.current) ref.current.src = src;
    return () => URL.revokeObjectURL(src);
  }, [photo.asset]);
  return <img ref={ref} src={photo.id ? url(photo.id) : undefined} alt={alt} draggable={false} className={className} />;
}

function PhotoPreview({ photos, selected, select, expand, close, disabled }: {
  photos: Photo[]; selected: number; select: (i: number) => void; expand?: () => void; close?: () => void; disabled: boolean;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const swiped = useRef(false);
  const current = photos[selected];
  const step = (delta: number) => select((selected + delta + photos.length) % photos.length);
  useEffect(() => {
    const row = strip.current;
    const button = row?.children[selected] as HTMLElement | undefined;
    if (row && button) row.scrollLeft = button.offsetLeft - (row.clientWidth - button.offsetWidth) / 2;
  }, [selected, photos.length]);

  return (
    <>
      <div className={`relative isolate flex min-h-0 items-center justify-center overflow-hidden ${expand ? "aspect-[1.36] max-h-[340px] w-full rounded-[18px] bg-[#1b2335]" : "flex-1"}`}>
        <button type="button" disabled={disabled} aria-label={expand ? `Expand photo ${selected + 1}` : "Close preview and return to photos"}
          className={`absolute inset-0 h-full w-full touch-pan-y select-none ${expand ? "cursor-zoom-in" : "cursor-zoom-out"}`}
          onPointerDown={(e) => {
            swiped.current = false;
            start.current = { x: e.clientX, y: e.clientY };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerCancel={() => { start.current = null; }}
          onPointerUp={(e) => {
            const from = start.current;
            start.current = null;
            if (!from || photos.length < 2) return;
            const dx = e.clientX - from.x;
            if (Math.abs(dx) > Math.max(35, Math.abs(e.clientY - from.y) * 1.5)) {
              swiped.current = true;
              step(dx < 0 ? 1 : -1);
            }
          }}
          onClick={(e) => { if (!swiped.current || e.detail === 0) (expand ?? close)?.(); }}>
          {expand && <Picture photo={current} className="absolute inset-0 h-full w-full scale-110 object-cover opacity-70 blur-xl" />}
          <Picture photo={current} className="relative h-full w-full object-contain" alt={`Product photo ${selected + 1}`} />
          {expand && <span className="pointer-events-none absolute inset-x-3 top-3 flex items-center justify-between text-white">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#101827bd] px-3 py-1.5 text-xs font-semibold backdrop-blur-md">
              {selected === 0 ? <><Star size={13} className="fill-[#ffdc83] text-[#ffdc83]" />Cover</> : `${selected + 1} of ${photos.length}`}
            </span>
            <span className="rounded-full bg-[#101827a6] p-2.5 backdrop-blur-md"><Expand size={17} /></span>
          </span>}
        </button>
        {photos.length > 1 && [-1, 1].map((d) => {
          const Icon = d < 0 ? ChevronLeft : ChevronRight;
          return <button type="button" key={d} aria-label={d < 0 ? "Previous photo" : "Next photo"} disabled={disabled}
            onClick={() => step(d)} className={`absolute grid size-10 place-items-center rounded-full bg-black/40 text-white backdrop-blur-md transition hover:bg-black/70 ${d < 0 ? "left-2" : "right-2"}`}>
            <Icon size={20} />
          </button>;
        })}
      </div>
      {photos.length > 1 && <div ref={strip} className={`relative flex max-w-full shrink-0 gap-1.5 overflow-x-auto overscroll-x-contain [scrollbar-width:thin] ${expand ? "" : "mx-auto"}`}>
        {photos.map((photo, i) => (
          <button key={photo.id ?? i} type="button" aria-pressed={selected === i} disabled={disabled} onClick={() => select(i)}
            aria-label={`View photo ${i + 1}${i === 0 ? ", cover" : ""}`}
            className={`relative size-[58px] shrink-0 rounded-[15px] border-2 p-0.5 transition focus-visible:-outline-offset-2 ${i !== selected ? "border-transparent hover:border-[var(--border-strong)]" : expand ? "border-[var(--accent-strong)]" : "border-white"}`}>
            <Picture photo={photo} className="h-full w-full rounded-[11px] bg-[var(--panel-2)] object-cover" />
            {i === 0 && <span className="absolute bottom-1.5 left-1.5 rounded-full bg-[#101827bc] p-1 text-white"><Star size={10} fill="currentColor" /></span>}
          </button>
        ))}
      </div>}
      <span className="sr-only" aria-live="polite">Photo {selected + 1} of {photos.length}{selected === 0 ? ", cover" : ""}</span>
    </>
  );
}

export function useProductPhotos(initial?: PhotoSource) {
  const { upload } = useStore();
  const [photos, setPhotos] = useState<Photo[]>(() => productPhotos(initial));
  const [cache] = useState(() => new WeakMap<File, string>());
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [selected, select] = useState(0);
  const [removed, setRemoved] = useState<{ photo: Photo; index: number }>();
  const [dialog, setDialog] = useState<"preview" | "crop" | null>(null);
  const [dragging, setDragging] = useState(false);
  const library = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const remaining = PHOTO_LIMIT - photos.length;
  const current = photos[selected];
  const close = () => setDialog(null);
  const step = (delta: number) => select((selected + delta + photos.length) % photos.length);

  useEffect(() => {
    if (!removed) return;
    const timer = setTimeout(() => setRemoved(undefined), 6000);
    return () => clearTimeout(timer);
  }, [removed]);

  const reset = (product?: PhotoSource) => {
    setPhotos(productPhotos(product));
    select(0);
    setRemoved(undefined);
    setError("");
    setDragging(false);
    close();
  };
  const save = async () => {
    setError("");
    setRemoved(undefined);
    try {
      return await uploadPhotos(photos, cache, (file, edited) => upload(file, { productPhoto: edited ? "edited" : "original" }), setProgress);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "Photo upload failed. Please try again.");
      return null;
    }
  };
  const add = (files: File[]) => {
    if (!files.length) return;
    if (!remaining) return setError("Remove a photo before adding another.");
    if (files.length > remaining) return setError(`Choose up to ${remaining} more ${remaining === 1 ? "photo" : "photos"}.`);
    if (files.some((file) => !accept.includes(file.type))) return setError("Choose JPEG, PNG, WebP or GIF images.");
    setError("");
    setRemoved(undefined);
    select(photos.length);
    setPhotos([...photos, ...files.map((asset) => ({ asset }))]);
  };
  const picked = (e: React.ChangeEvent<HTMLInputElement>) => {
    add(Array.from(e.target.files ?? []));
    e.target.value = "";
  };
  const cover = () => {
    setPhotos(makeCover(photos, selected));
    select(0);
    setRemoved(undefined);
  };
  const remove = () => {
    setRemoved({ photo: current, index: selected });
    setPhotos(photos.filter((_, i) => i !== selected));
    select(Math.max(0, Math.min(selected, photos.length - 2)));
    setError("");
  };
  const undo = () => {
    if (!removed) return;
    const restored = [...photos];
    restored.splice(removed.index, 0, removed.photo);
    setPhotos(restored);
    select(removed.index);
    setRemoved(undefined);
    setError("");
  };
  const picker = (disabled: boolean) => {
    const preview = { photos, selected, select, disabled };
    const choose = () => library.current?.click();
    const buttons = (
      <>
        <button type="button" aria-label="Add photos" onClick={choose} title="Add photos"
          className={`inline-flex items-center justify-center gap-2 bg-[var(--accent)] text-[14px] font-semibold text-white shadow-[0_4px_10px_rgba(23,105,210,.18)] transition hover:brightness-95 active:scale-95 ${current ? "size-11 rounded-full" : "min-h-12 flex-1 rounded-2xl px-3"}`}>
          {current ? <Plus size={21} /> : <><Images size={20} /> Add photos</>}
        </button>
        <button type="button" aria-label="Camera" onClick={() => camera.current?.click()}
          className={`hidden items-center justify-center gap-2 text-sm font-semibold [@media(pointer:coarse)]:inline-flex ${current ? "size-11 rounded-full bg-[var(--accent-soft)] text-[var(--accent-strong)]" : "min-h-12 flex-1 rounded-2xl bg-[var(--panel)] px-2"}`}>
          <Camera size={20} />{!current && "Camera"}
        </button>
      </>
    );
    return (
      <fieldset disabled={disabled} aria-busy={disabled} className="relative min-w-0 space-y-2.5 disabled:opacity-70"
        onKeyDown={(e) => {
          if (disabled || photos.length < 2 || dialog || !["ArrowLeft", "ArrowRight"].includes(e.key)) return;
          e.preventDefault();
          step(e.key === "ArrowRight" ? 1 : -1);
        }}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = disabled || !remaining ? "none" : "copy";
          if (!disabled && remaining) setDragging(true);
        }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (!disabled) add(Array.from(e.dataTransfer.files));
        }}>
        <legend className="sr-only">Product photos {photos.length} / {PHOTO_LIMIT}</legend>
        <input type="file" multiple hidden ref={library} accept={accept.join(",")} onChange={picked} />
        <input type="file" hidden ref={camera} capture="environment" accept="image/*" onChange={picked} />
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[16px] font-semibold">Product photos</span>
          <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-semibold tabular-nums text-[var(--accent-strong)]">{photos.length} / {PHOTO_LIMIT}</span>
          {current && remaining > 0 && <div className="ml-auto flex flex-row-reverse gap-2">{buttons}</div>}
        </div>
        {!current ? (
          <div className="space-y-4 rounded-[23px] border border-[#d8e6fa] bg-[linear-gradient(140deg,#e4f2ff,#f0f6ff_51%,#eeeaff)] p-[15px] text-center dark:border-[#354a66] dark:bg-[linear-gradient(140deg,#183348,#202b46_55%,#302944)]">
            <div className="cursor-pointer" onClick={choose}>
              <PhotoArt />
              <p className="text-[16px] font-semibold">Show your product</p>
              <p className="mx-auto mt-1 max-w-[265px] text-[13px] leading-[18px] text-[var(--muted)]">Your first photo is the cover. You can change it anytime.</p>
            </div>
            <div className="mx-auto flex max-w-[340px] gap-2">{buttons}</div>
            <p className="text-xs text-[var(--muted)] [@media(pointer:coarse)]:hidden">Or drag and drop up to {PHOTO_LIMIT} photos here</p>
          </div>
        ) : (
          <div className="min-w-0 space-y-2.5 rounded-[26px] border border-[var(--border)] bg-[var(--panel)] p-[9px]">
            <PhotoPreview {...preview} expand={() => setDialog("preview")} />
            <div className="flex flex-wrap gap-2">
              {selected > 0 && <button type="button" onClick={cover} className={`${action} text-[var(--accent-strong)]`}><Star size={16} />Set cover</button>}
              {current.asset && ["image/jpeg", "image/png"].includes(current.asset.type) && <button type="button" className={action} onClick={() => setDialog("crop")}><Crop size={16} />Crop</button>}
              <button type="button" onClick={remove} className={`${action} text-[var(--danger)]`}><Trash2 size={16} />Remove</button>
            </div>
          </div>
        )}
        {removed && <div className="flex min-h-11 items-center justify-between rounded-[14px] bg-[var(--panel-2)] px-3 text-[13px]">
          <span role="status">Photo removed</span>
          <button type="button" onClick={undo} className="flex min-h-11 items-center gap-1.5 font-semibold text-[var(--accent-strong)]"><Undo2 size={16} />Undo</button>
        </div>}
        {progress && <p role="status" className="flex items-center gap-2 text-sm text-[var(--accent-strong)]"><LoaderCircle size={16} className="animate-spin" />{progress}</p>}
        {error && <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>}
        {dragging && !disabled && <div className="pointer-events-none absolute inset-0 grid place-content-center justify-items-center gap-2 rounded-[23px] border-2 border-dashed border-[var(--accent-strong)] bg-[var(--accent-soft)] font-semibold text-[var(--accent-strong)]">
          <Images size={30} /> Drop photos here
        </div>}
        {dialog === "preview" && <PhotoDialog fullscreen title={`${selected + 1} of ${photos.length}${selected === 0 ? "   ·   Cover" : ""}`} close={close} step={step}>
          <PhotoPreview {...preview} close={close} />
        </PhotoDialog>}
        {dialog === "crop" && current.asset && <PhotoCrop file={current.asset} close={close} apply={(asset) => {
          setPhotos(photos.map((photo, i) => i === selected ? { asset, edited: true } : photo));
          close();
        }} />}
      </fieldset>
    );
  };
  return { picker, save, reset };
}

export function ProductGallery({ product, name, previewOnly }: { product: PhotoSource; name: string; previewOnly?: boolean }) {
  const photos = productPhotos(product);
  const [index, setIndex] = useState<number | null>(null);
  const count = photos.length;
  if (!count) return null;
  if (previewOnly) return <img src={url(photos[0].id)} alt="" loading="lazy" className="size-full object-cover" />;
  const current = Math.min(index ?? 0, count - 1);
  const step = (delta: number) => setIndex((current + delta + count) % count);
  return (
    <>
      <button type="button" onClick={() => setIndex(0)} aria-label={`View ${name}, ${count} ${count === 1 ? "photo" : "photos"}`}
        className="relative h-full w-full cursor-zoom-in overflow-hidden">
        <img src={url(photos[0].id)} alt={name} loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
        {count > 1 && <span className="absolute bottom-1 right-1 flex items-center gap-1 rounded-full bg-black/70 px-1.5 py-0.5 text-xs font-semibold text-white"><Images size={13} />{count}</span>}
      </button>
      {index !== null && createPortal(
        <Modal open wide title={name} onClose={() => setIndex(null)}>
          <div className="space-y-3">
            <img key={photos[current].id} src={url(photos[current].id)} alt={`${name}, photo ${current + 1}`} className="h-[60dvh] w-full rounded-xl bg-[var(--panel-2)] object-contain" />
            {count > 1 && <div className="flex items-center justify-center gap-5">
              <button type="button" aria-label="Previous photo" className="rounded-full border border-[var(--border)] p-2.5" onClick={() => step(-1)}><ChevronLeft size={20} /></button>
              <span aria-live="polite" className="text-sm font-medium tabular-nums">{current + 1} / {count}</span>
              <button type="button" aria-label="Next photo" className="rounded-full border border-[var(--border)] p-2.5" onClick={() => step(1)}><ChevronRight size={20} /></button>
            </div>}
          </div>
        </Modal>, document.body)}
    </>
  );
}
