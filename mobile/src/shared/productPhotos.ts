export const PHOTO_LIMIT = 10;
export const PHOTO_QUALITY = 0.92;
export const PHOTO_EDGE = 2560;
export type PhotoSource = { image?: { id: string }; images?: { id: string }[] };
export type PhotoDraft<T> = { id: string; asset?: never } | { id?: never; asset: T; edited?: boolean };

export function productPhotos(product?: PhotoSource): { id: string }[] {
  return product?.images?.length ? product.images : product?.image ? [product.image] : [];
}

export function makeCover<T>(photos: T[], index: number): T[] {
  return [photos[index], ...photos.slice(0, index), ...photos.slice(index + 1)];
}

// Leave small images and animated formats intact. Keep transparency when resizing PNGs.
export function photoPlan(width: number, height: number, mime: string, size?: number) {
  if (mime === "image/gif" || mime === "image/webp") return null;
  const scale = Math.min(1, PHOTO_EDGE / Math.max(width, height));
  const png = mime === "image/png";
  if (scale === 1 && (png || (mime === "image/jpeg" && (size ?? Infinity) <= 512 * 1024))) return null;
  return {
    width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)),
    mime: png ? "image/png" : "image/jpeg",
  };
}

export async function browserProductPhoto(file: File): Promise<File> {
  if (!["image/jpeg", "image/png"].includes(file.type)) return file;
  let bitmap: ImageBitmap | undefined;
  try {
    bitmap = await createImageBitmap(file);
    const plan = photoPlan(bitmap.width, bitmap.height, file.type, file.size);
    if (!plan) return file;
    const canvas = document.createElement("canvas");
    canvas.width = plan.width;
    canvas.height = plan.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bitmap, 0, 0, plan.width, plan.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, plan.mime, PHOTO_QUALITY));
    if (!blob || blob.type !== plan.mime || blob.size >= file.size) return file;
    return new File([blob], file.name, { type: plan.mime });
  } catch {
    return file;
  } finally {
    bitmap?.close();
  }
}

// One upload at a time bounds peak image memory. Keep completed IDs for a retry of the same form.
export async function uploadPhotos<T extends object>(
  photos: PhotoDraft<T>[], cache: WeakMap<T, string>, send: (asset: T, edited: boolean) => Promise<{ id: string }>,
  progress: (label: string) => void,
) {
  const ids: string[] = [];
  try {
    for (const photo of photos) {
      if (photo.id !== undefined) { ids.push(photo.id); continue; }
      let id = cache.get(photo.asset);
      if (!id) {
        progress(`Uploading photo ${ids.length + 1} of ${photos.length}…`);
        id = (await send(photo.asset, !!photo.edited)).id;
        cache.set(photo.asset, id);
      }
      ids.push(id);
    }
    return ids;
  } finally {
    progress("");
  }
}
