// SPDX-License-Identifier: Apache-2.0
// Modified for Business Messaging. See README.md for changes from ZenAd.
import type { Creative } from "./core";
import { renderAdVerifications, type VerificationVendor } from "./verification";

export interface VastTrackingEvents {
  impression: string;
  start?: string;
  firstQuartile?: string;
  midpoint?: string;
  thirdQuartile?: string;
  complete?: string;
  click?: string;
}

export interface VastDocumentInput {
  adId: string;
  sequence?: number;
  impressionId: string;
  campaignId: string;
  creative: Creative;
  tracking: VastTrackingEvents;
  adSystem?: string;
  /** Third-party verification vendors → an OMID `<AdVerifications>` node. */
  verifications?: readonly VerificationVendor[];
}

const trackingEventNames = [
  "start",
  "firstQuartile",
  "midpoint",
  "thirdQuartile",
  "complete"
] as const;

/** Renders a single `<Ad>` element (the building block of a single VAST or a pod). */
function renderAd(input: VastDocumentInput, sequence: number | undefined = input.sequence): string {
  if (input.creative.format !== "video") {
    throw new Error("VAST can only be generated for video creatives.");
  }

  const duration = formatVastDuration(input.creative.durationSeconds ?? 15);
  const media = input.creative.asset;
  const trackingEvents = trackingEventNames
    .map((event) => {
      const url = input.tracking[event];
      return url
        ? `          <Tracking event="${event}"><![CDATA[${url}]]></Tracking>`
        : undefined;
    })
    .filter(Boolean)
    .join("\n");

  const adVerifications = input.verifications?.length
    ? `\n${renderAdVerifications(input.verifications)}`
    : "";

  return `  <Ad id="${escapeXml(input.adId)}"${sequence ? ` sequence="${sequence}"` : ""}>
    <InLine>
      <AdSystem version="0.1.0">${escapeXml(input.adSystem ?? "ZenAd")}</AdSystem>
      <AdTitle>${escapeXml(input.creative.name)}</AdTitle>
      <Impression id="${escapeXml(input.impressionId)}"><![CDATA[${input.tracking.impression}]]></Impression>${adVerifications}
      <Creatives>
        <Creative id="${escapeXml(input.creative.id)}" adId="${escapeXml(input.campaignId)}">
          <Linear>
            <Duration>${duration}</Duration>
            <TrackingEvents>
${trackingEvents}
            </TrackingEvents>
            <VideoClicks>
              <ClickThrough><![CDATA[${input.creative.clickThroughUrl}]]></ClickThrough>
${input.tracking.click ? `              <ClickTracking><![CDATA[${input.tracking.click}]]></ClickTracking>` : ""}
            </VideoClicks>
            <MediaFiles>
              <MediaFile delivery="${escapeXml(media.delivery ?? "progressive")}" type="${escapeXml(media.mimeType)}"${media.width ? ` width="${media.width}"` : ""}${media.height ? ` height="${media.height}"` : ""}${media.bitrate ? ` bitrate="${media.bitrate}"` : ""}><![CDATA[${media.url}]]></MediaFile>
            </MediaFiles>
          </Linear>
        </Creative>
      </Creatives>
    </InLine>
  </Ad>`;
}

export function generateVast(input: VastDocumentInput): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<VAST version="4.3">
${renderAd(input)}
</VAST>`;
}

/**
 * Generates a VAST 4.3 ad pod — multiple ads played back-to-back in one break.
 * Ads are sequenced 1..N (an explicit `sequence` on an input is preserved).
 */
export function generateVastPod(ads: readonly VastDocumentInput[]): string {
  if (ads.length === 0) {
    throw new Error("An ad pod must contain at least one ad.");
  }
  const adElements = ads.map((ad, index) => renderAd(ad, ad.sequence ?? index + 1)).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<VAST version="4.3">
${adElements}
</VAST>`;
}

// --------------------------------------------------------------------------
// VMAP 1.0 — ad-break scheduling around video content (pre/mid/post-roll, CTV)
// https://www.iab.com/guidelines/digital-video-multiple-ad-playlist-vmap/
// --------------------------------------------------------------------------

export interface VmapAdBreak {
  breakId: string;
  /** "start" | "end" | "HH:MM:SS(.mmm)" | "N%". */
  timeOffset: string;
  breakType?: "linear" | "nonlinear" | "display";
  /** Inline VAST (a single ad or a pod). Takes precedence over `adTagUri`. */
  vastXml?: string;
  /** A VAST tag the player fetches at break time. */
  adTagUri?: string;
  allowMultipleAds?: boolean;
}

const TIME_OFFSET = /^(start|end|\d{1,3}%|\d{2}:\d{2}:\d{2}(\.\d{1,3})?)$/;

function renderAdBreak(adBreak: VmapAdBreak): string {
  if (!TIME_OFFSET.test(adBreak.timeOffset)) {
    throw new Error(`Invalid VMAP timeOffset: ${adBreak.timeOffset}`);
  }
  if (!adBreak.vastXml && !adBreak.adTagUri) {
    throw new Error(`AdBreak ${adBreak.breakId} needs vastXml or adTagUri.`);
  }

  const adData = adBreak.vastXml
    ? `      <vmap:VASTAdData>\n${indent(stripXmlDeclaration(adBreak.vastXml), 8)}\n      </vmap:VASTAdData>`
    : `      <vmap:AdTagURI templateType="vast4"><![CDATA[${adBreak.adTagUri}]]></vmap:AdTagURI>`;

  return `  <vmap:AdBreak timeOffset="${escapeXml(adBreak.timeOffset)}" breakType="${adBreak.breakType ?? "linear"}" breakId="${escapeXml(adBreak.breakId)}">
    <vmap:AdSource id="${escapeXml(adBreak.breakId)}-src" allowMultipleAds="${adBreak.allowMultipleAds ?? true}" followRedirects="true">
${adData}
    </vmap:AdSource>
  </vmap:AdBreak>`;
}

/** Generates a VMAP 1.0 playlist scheduling the given ad breaks. */
export function generateVmap(breaks: readonly VmapAdBreak[]): string {
  const adBreaks = breaks.map(renderAdBreak).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<vmap:VMAP xmlns:vmap="http://www.iab.net/videosuite/vmap" version="1.0">
${adBreaks}
</vmap:VMAP>`;
}

export function formatVastDuration(totalSeconds: number): string {
  const boundedSeconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(boundedSeconds / 3600);
  const minutes = Math.floor((boundedSeconds % 3600) / 60);
  const seconds = boundedSeconds % 60;

  return [hours, minutes, seconds].map((part) => String(part).padStart(2, "0")).join(":");
}

/** Removes the XML declaration so VAST can be embedded inside VMAP VASTAdData. */
export function stripXmlDeclaration(xml: string): string {
  return xml.replace(/^\s*<\?xml[^?]*\?>\s*/i, "");
}

function indent(text: string, spaces: number): string {
  const pad = " ".repeat(spaces);
  return text
    .split("\n")
    .map((line) => (line ? pad + line : line))
    .join("\n");
}

export function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}
