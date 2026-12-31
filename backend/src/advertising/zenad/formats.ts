// SPDX-License-Identifier: Apache-2.0
/**
 * Creative format catalog (#7). The decision/serving core renders `display` and
 * `video` today; the additional formats are schema-supported with their
 * rendering described here so renderers can be added without touching intake or
 * moderation.
 */
export type CreativeFormat =
  | "display"
  | "video"
  | "native"
  | "audio"
  | "ctv"
  | "interstitial"
  | "rewarded";

export interface FormatSpec {
  format: CreativeFormat;
  /** broad media class for rendition planning */
  media: "image" | "video" | "audio" | "structured";
  /** rendering is implemented today vs. a documented extension */
  rendered: boolean;
  allowedMimeTypes: string[];
  requiresDimensions: boolean;
  requiresDuration: boolean;
}

export const FORMAT_SPECS: Record<CreativeFormat, FormatSpec> = {
  display: {
    format: "display",
    media: "image",
    rendered: true,
    allowedMimeTypes: ["image/jpeg", "image/png", "image/webp", "image/gif"],
    requiresDimensions: true,
    requiresDuration: false
  },
  video: {
    format: "video",
    media: "video",
    rendered: true,
    allowedMimeTypes: ["video/mp4", "video/webm"],
    requiresDimensions: true,
    requiresDuration: true
  },
  native: {
    format: "native",
    media: "structured",
    rendered: false,
    allowedMimeTypes: ["image/jpeg", "image/png", "image/webp"],
    requiresDimensions: false,
    requiresDuration: false
  },
  audio: {
    format: "audio",
    media: "audio",
    rendered: false,
    allowedMimeTypes: ["audio/mpeg", "audio/mp4", "audio/aac"],
    requiresDimensions: false,
    requiresDuration: true
  },
  ctv: {
    format: "ctv",
    media: "video",
    rendered: false,
    allowedMimeTypes: ["video/mp4"],
    requiresDimensions: true,
    requiresDuration: true
  },
  interstitial: {
    format: "interstitial",
    media: "image",
    rendered: false,
    allowedMimeTypes: ["image/jpeg", "image/png", "image/webp"],
    requiresDimensions: true,
    requiresDuration: false
  },
  rewarded: {
    format: "rewarded",
    media: "video",
    rendered: false,
    allowedMimeTypes: ["video/mp4", "video/webm"],
    requiresDimensions: true,
    requiresDuration: true
  }
};

export function getFormatSpec(format: string): FormatSpec | undefined {
  return FORMAT_SPECS[format as CreativeFormat];
}
