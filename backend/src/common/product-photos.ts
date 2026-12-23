import type { Attachment } from "./contract";

// Keep the cover at the root of the existing JSONB column so single-photo rows need no migration.
export type ProductPhoto = Attachment & { additional?: Attachment[] };

export function photoFields(photo: ProductPhoto | null) {
  if (!photo) return { image: undefined, images: undefined };
  const { additional = [], ...image } = photo;
  return { image, images: [image, ...additional] };
}
