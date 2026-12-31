// SPDX-License-Identifier: Apache-2.0
import { getFormatSpec } from "./formats.js";

/**
 * Creative moderation (#7). Runs policy checks at intake and returns a review
 * verdict. Hard violations reject outright; soft signals route to manual review.
 */
export interface CreativeForReview {
  format: string;
  name: string;
  clickThroughUrl: string;
  asset: { url: string; mimeType: string; width?: number; height?: number; durationSeconds?: number };
  advertiserDomain?: string;
}

export interface CreativePolicy {
  /** if set, the advertiser/click domain must be on this allowlist */
  allowedDomains?: string[];
  blockedDomains?: string[];
  /** substrings that are not allowed in the creative name/landing page */
  bannedTerms?: string[];
  /** require https landing pages (default true) */
  requireHttps?: boolean;
  /** max video/audio duration in seconds */
  maxDurationSeconds?: number;
}

export type ReviewStatus = "approved" | "rejected" | "needs_review";

export interface ReviewVerdict {
  status: ReviewStatus;
  violations: string[];
  warnings: string[];
}

function domainOf(url: string): string | undefined {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return undefined;
  }
}

export function reviewCreative(creative: CreativeForReview, policy: CreativePolicy = {}): ReviewVerdict {
  const violations: string[] = [];
  const warnings: string[] = [];
  const requireHttps = policy.requireHttps ?? true;

  const spec = getFormatSpec(creative.format);
  if (!spec) {
    violations.push(`unknown_format:${creative.format}`);
  } else {
    if (!spec.allowedMimeTypes.includes(creative.asset.mimeType)) {
      violations.push(`mime_not_allowed:${creative.asset.mimeType}`);
    }
    if (spec.requiresDimensions && !(creative.asset.width && creative.asset.height)) {
      violations.push("missing_dimensions");
    }
    if (spec.requiresDuration && !creative.asset.durationSeconds) {
      violations.push("missing_duration");
    }
    if (!spec.rendered) {
      warnings.push(`format_not_yet_rendered:${creative.format}`);
    }
  }

  // Landing page
  if (requireHttps && !creative.clickThroughUrl.startsWith("https://")) {
    violations.push("click_url_not_https");
  }
  const clickDomain = creative.advertiserDomain ?? domainOf(creative.clickThroughUrl);
  if (clickDomain) {
    if (policy.blockedDomains?.includes(clickDomain)) violations.push(`domain_blocked:${clickDomain}`);
    if (policy.allowedDomains && !policy.allowedDomains.includes(clickDomain)) {
      violations.push(`domain_not_allowlisted:${clickDomain}`);
    }
  } else {
    warnings.push("undetermined_landing_domain");
  }

  // Banned terms
  const haystack = `${creative.name} ${creative.clickThroughUrl}`.toLowerCase();
  for (const term of policy.bannedTerms ?? []) {
    if (haystack.includes(term.toLowerCase())) violations.push(`banned_term:${term}`);
  }

  // Duration cap
  if (
    policy.maxDurationSeconds &&
    creative.asset.durationSeconds &&
    creative.asset.durationSeconds > policy.maxDurationSeconds
  ) {
    violations.push(`duration_exceeds_max:${creative.asset.durationSeconds}`);
  }

  let status: ReviewStatus;
  if (violations.length > 0) status = "rejected";
  else if (warnings.length > 0) status = "needs_review";
  else status = "approved";

  return { status, violations, warnings };
}
