"use client";

import { BookOpen, Box, Gamepad2, Shirt, Smartphone, Tag, Zap } from "lucide-react";
import type { P2PAd } from "@/lib/p2p/types";
import { ProductGallery } from "./ProductPhotos";

function categoryIcon(category = "") {
  if (/course|class|learn|tutor|book/i.test(category)) return BookOpen;
  if (/cloth|fashion|wear|shirt|dress/i.test(category)) return Shirt;
  if (/ai|tool|software|app|saas/i.test(category)) return Zap;
  if (/3d|model|design|art/i.test(category)) return Box;
  if (/game/i.test(category)) return Gamepad2;
  if (/phone|electronic|gadget|watch|speaker/i.test(category)) return Smartphone;
  return Tag;
}

export function ListingImage({ ad, size = 108, previewOnly }: { ad: P2PAd; size?: number; previewOnly?: boolean }) {
  const Icon = categoryIcon(ad.category);
  const tone = Icon === BookOpen ? "bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-200"
    : Icon === Box || Icon === Gamepad2 ? "bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-200"
    : "bg-[var(--accent-soft)] text-[var(--accent-strong)]";
  return <span style={{ width: size, height: size }} className={"relative grid shrink-0 place-items-center overflow-hidden rounded-2xl " + tone}>
    {ad.image ? <ProductGallery product={ad} name={ad.product} previewOnly={previewOnly} /> : <>
      <span aria-hidden className="absolute -top-1/2 -right-1/3 size-full rounded-full bg-current opacity-10" />
      <Icon aria-hidden size={size * 0.43} strokeWidth={1.6} />
    </>}
  </span>;
}
