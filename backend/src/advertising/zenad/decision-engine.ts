// SPDX-License-Identifier: Apache-2.0
// Modified for Business Messaging. See README.md for changes from ZenAd.
import {
  adRequestSchema,
  type AdRequest,
  type AdSlot,
  type Campaign,
  type Creative,
  type DecisionResponse,
  type InventorySnapshot
} from "./core";
import { evaluateBrandSafety, type BrandSafetyPolicy } from "./brand-safety";
import { createZenAdId, pickHighestBy, type Clock, systemClock } from "./shared";
import { generateVast } from "./vast-generator";
import type { VerificationVendor } from "./verification";

export interface FrequencyCapStore {
  getImpressionCount(userId: string, campaignId: string, windowHours: number): Promise<number>;
  recordImpression(userId: string, campaignId: string): Promise<void>;
}

export interface ViewerHistory {
  views: number;
  lastSeenMs?: number;
}

export interface DecisionEngineOptions {
  publicBaseUrl: string;
  assetBaseUrl?: string;
  clock?: Clock;
  frequencyCapStore?: FrequencyCapStore;
  /** Confirmed views for this account in the rolling 24-hour window, by campaign. */
  // Local ranking signal only affects selection after ZenAd eligibility and rotation.
  rank?: ReadonlyMap<string,number>;
  viewerHistory?: ReadonlyMap<string, ViewerHistory>;
  rng?: () => number;
  /** Brand-safety floor: refuse to serve on content matching blocked GARM categories. */
  brandSafety?: BrandSafetyPolicy;
  /** Third-party verification vendors injected into served VAST (OMID). */
  verifications?: readonly VerificationVendor[];
}

export interface DecisionTrace {
  requestId: string;
  consideredCampaigns: number;
  eligibleCampaigns: number;
  selectedCampaignId?: string;
  selectedCreativeId?: string;
  noFillReason?: string;
}

export interface DecisionResult {
  response: DecisionResponse;
  trace: DecisionTrace;
}

export async function decideAd(
  rawRequest: unknown,
  inventory: InventorySnapshot,
  options: DecisionEngineOptions
): Promise<DecisionResult> {
  const request = adRequestSchema.parse(rawRequest);
  const clock = options.clock ?? systemClock;
  const rng = options.rng ?? Math.random;
  const slot = inventory.slots.find(
    (candidate) => candidate.code === request.slotCode && candidate.enabled
  );

  if (!slot) {
    return noFill(request.id, "slot not found or disabled", 0, 0);
  }

  // Brand-safety floor: refuse to serve on content matching blocked GARM
  // categories (publisher/exchange protection), before any campaign is chosen.
  if (options.brandSafety) {
    const safety = evaluateBrandSafety(
      { keywords: request.content.keywords, genres: request.content.genres, ...(request.content.title ? { text: request.content.title } : {}) },
      options.brandSafety
    );
    if (!safety.suitable) {
      return noFill(request.id, `brand safety: blocked by ${safety.blockedBy.join(", ")}`, inventory.campaigns.length, 0);
    }
  }

  if (!slot.allowedResponseFormats.includes(request.responseFormat)) {
    return noFill(request.id, `response format ${request.responseFormat} is not allowed for slot`, 0, 0);
  }

  const now = clock.now();
  let eligible = inventory.campaigns
    .filter((campaign) => isCampaignEligible(campaign, inventory.app.id, now))
    .filter((campaign) => !isBudgetExhausted(campaign, now))
    .map((campaign) => ({
      campaign,
      creative: pickCreativeForSlot(campaign.creatives, slot, request, rng)
    }))
    .filter((candidate): candidate is { campaign: Campaign; creative: Creative } => Boolean(candidate.creative))
    .filter(({ campaign }) => campaign.bidCpmMicros >= slot.floorCpmMicros)
    .filter(({ campaign }) => matchesTargeting(campaign, request));

  if (options.frequencyCapStore && request.user.id) {
    const userId = request.user.id;
    const capChecks = await Promise.all(
      eligible.map(async ({ campaign }) => {
        const cap = (campaign as Campaign & { frequencyCap?: { maxImpressions: number; windowHours: number } }).frequencyCap;
        if (!cap) return true;
        const count = await options.frequencyCapStore!.getImpressionCount(userId, campaign.id, cap.windowHours);
        return count < cap.maxImpressions;
      })
    );
    eligible = eligible.filter((_, i) => capChecks[i]);
  }

  const pool = options.viewerHistory ? rotateCampaigns(eligible, options.viewerHistory) : eligible;
  const selected = pickHighestBy(
    pool,
    ({ campaign, creative }) => campaign.priority * 1_000_000_000 + (options.rank?.has(campaign.id)?options.rank.get(campaign.id)!*999_000_000:campaign.bidCpmMicros) + creative.weight + rng() * 0.5
  );

  if (!selected) {
    return noFill(request.id, "no eligible campaign", inventory.campaigns.length, eligible.length);
  }

  if (options.frequencyCapStore && request.user.id) {
    void options.frequencyCapStore.recordImpression(request.user.id, selected.campaign.id);
  }

  const impressionId = createZenAdId("imp");
  const trackers = buildTrackers(options.publicBaseUrl, impressionId, selected.campaign.id, selected.creative.id);
  const response =
    selected.creative.format === "video"
      ? createVideoResponse(request, selected.campaign, selected.creative, impressionId, trackers, options)
      : createDisplayResponse(request, selected.campaign, selected.creative, impressionId, trackers, options);

  return {
    response,
    trace: {
      requestId: request.id,
      consideredCampaigns: inventory.campaigns.length,
      eligibleCampaigns: eligible.length,
      selectedCampaignId: selected.campaign.id,
      selectedCreativeId: selected.creative.id
    }
  };
}

// Rotate only after targeting, pacing and cap checks. A new campaign gets a turn
// without monopolizing delivery while catching up with a long-running campaign.
function rotateCampaigns<T extends { campaign: Campaign }>(
  eligible: T[], history: ReadonlyMap<string, ViewerHistory>
): T[] {
  if (eligible.length < 2) return eligible;
  const priority = pickHighestBy(eligible, item => item.campaign.priority)!.campaign.priority;
  const tier = eligible.filter(item => item.campaign.priority === priority);
  if (tier.length === 1) return tier;

  const lastSeen = (item: T) => history.get(item.campaign.id)?.lastSeenMs ?? 0;
  const latest = pickHighestBy(tier, lastSeen)!;
  const choices = lastSeen(latest) ? tier.filter(item => item !== latest) : tier;
  const views = (item: T) => history.get(item.campaign.id)?.views ?? 0;
  const fewest = choices.reduce((min, item) => Math.min(min, views(item)), Infinity);
  return choices.filter(item => views(item) === fewest);
}

function createDisplayResponse(
  request: AdRequest,
  campaign: Campaign,
  creative: Creative,
  impressionId: string,
  trackers: ReturnType<typeof buildTrackers>,
  options: DecisionEngineOptions
): DecisionResponse {
  return {
    kind: "display",
    requestId: request.id,
    impressionId,
    campaignId: campaign.id,
    creativeId: creative.id,
    imageUrl: resolveAssetUrl(creative.asset.url, options),
    clickThroughUrl: creative.clickThroughUrl,
    width: creative.asset.width,
    height: creative.asset.height,
    trackers: {
      impression: trackers.impression,
      click: trackers.click
    }
  };
}

function createVideoResponse(
  request: AdRequest,
  campaign: Campaign,
  creative: Creative,
  impressionId: string,
  trackers: ReturnType<typeof buildTrackers>,
  options: DecisionEngineOptions
): DecisionResponse {
  const creativeWithResolvedAsset: Creative = {
    ...creative,
    asset: {
      ...creative.asset,
      url: resolveAssetUrl(creative.asset.url, options)
    }
  };

  return {
    kind: "vast",
    requestId: request.id,
    impressionId,
    campaignId: campaign.id,
    creativeId: creative.id,
    vastXml: generateVast({
      adId: campaign.id,
      impressionId,
      campaignId: campaign.id,
      creative: creativeWithResolvedAsset,
      tracking: {
        impression: trackers.impression,
        start: trackers.videoStart,
        firstQuartile: trackers.videoFirstQuartile,
        midpoint: trackers.videoMidpoint,
        thirdQuartile: trackers.videoThirdQuartile,
        complete: trackers.videoComplete,
        click: trackers.click
      },
      ...(options.verifications?.length ? { verifications: options.verifications } : {})
    })
  };
}

function isBudgetExhausted(
  campaign: Campaign & { remainingDailyBudgetMicros?: number },
  now: Date
): boolean {
  const remaining = campaign.remainingDailyBudgetMicros;
  if (remaining === undefined || !campaign.dailyBudgetMicros) return false;
  if (remaining <= 0) return true;
  // Linear pacing: block if spending ahead of schedule by more than 5%
  const dayFraction = (now.getUTCHours() * 60 + now.getUTCMinutes()) / (24 * 60);
  const percentSpent = 1 - remaining / campaign.dailyBudgetMicros;
  return percentSpent > dayFraction + 0.05;
}

function isCampaignEligible(campaign: Campaign, appId: string, now: Date): boolean {
  const startsAt = new Date(campaign.startsAt);
  const endsAt = campaign.endsAt ? new Date(campaign.endsAt) : undefined;

  return (
    campaign.status === "active" &&
    campaign.appIds.includes(appId) &&
    startsAt <= now &&
    (!endsAt || endsAt >= now)
  );
}

function pickCreativeForSlot(
  creatives: readonly Creative[],
  slot: AdSlot,
  request: AdRequest,
  rng: () => number = Math.random
): Creative | undefined {
  const requestedFormat = request.responseFormat === "json" ? "display" : slot.allowedFormats[0];
  const candidates = creatives.filter(
    (creative) =>
      creative.enabled &&
      slot.allowedFormats.includes(creative.format) &&
      (creative.format === requestedFormat || (slot.kind === "feed" && request.responseFormat === "openrtb")) &&
      matchesDuration(creative, slot, request)
  );

  return weightedRandomPick(candidates, (creative) => creative.weight, rng);
}

export function weightedRandomPick<T>(items: readonly T[], weightFn: (item: T) => number, rng: () => number = Math.random): T | undefined {
  if (items.length === 0) return undefined;
  const totalWeight = items.reduce((sum, item) => sum + weightFn(item), 0);
  if (totalWeight === 0) return items[0];

  let threshold = rng() * totalWeight;
  for (const item of items) {
    threshold -= weightFn(item);
    if (threshold <= 0) return item;
  }
  return items[items.length - 1];
}

function matchesDuration(creative: Creative, slot: AdSlot, request: AdRequest): boolean {
  if (creative.format !== "video") {
    return true;
  }

  const duration = creative.durationSeconds ?? request.content.durationSeconds;
  if (!duration) {
    return true;
  }

  if (slot.minDurationSeconds && duration < slot.minDurationSeconds) {
    return false;
  }

  if (slot.maxDurationSeconds && duration > slot.maxDurationSeconds) {
    return false;
  }

  return true;
}

function matchesTargeting(campaign: Campaign, request: AdRequest): boolean {
  const targeting = campaign.targeting;

  if (targeting.countries.length > 0 && (!request.user.country || !targeting.countries.includes(request.user.country))) {
    return false;
  }

  if (targeting.devices.length > 0 && !targeting.devices.includes(request.user.device)) {
    return false;
  }

  if (targeting.genres.length > 0 && !request.content.genres.some((genre) => targeting.genres.includes(genre))) {
    return false;
  }

  if (
    targeting.keywords.length > 0 &&
    !request.content.keywords.some((keyword) => targeting.keywords.includes(keyword))
  ) {
    return false;
  }

  // Audience segment targeting (#3): the request carries the user's resolved
  // segment memberships; a segment-targeted campaign requires overlap.
  if (
    targeting.segments.length > 0 &&
    !request.user.segments.some((segment) => targeting.segments.includes(segment))
  ) {
    return false;
  }

  if (
    targeting.minVideoDurationSeconds &&
    request.content.durationSeconds &&
    request.content.durationSeconds < targeting.minVideoDurationSeconds
  ) {
    return false;
  }

  if (
    targeting.maxVideoDurationSeconds &&
    request.content.durationSeconds &&
    request.content.durationSeconds > targeting.maxVideoDurationSeconds
  ) {
    return false;
  }

  return true;
}

function buildTrackers(publicBaseUrl: string, impressionId: string, campaignId: string, creativeId: string) {
  const base = publicBaseUrl.replace(/\/$/, "");
  const query = `imp=${encodeURIComponent(impressionId)}&camp=${encodeURIComponent(campaignId)}&crt=${encodeURIComponent(creativeId)}`;

  return {
    impression: `${base}/v1/events/impression?${query}`,
    click: `${base}/v1/events/click?${query}`,
    videoStart: `${base}/v1/events/video_start?${query}`,
    videoFirstQuartile: `${base}/v1/events/video_first_quartile?${query}`,
    videoMidpoint: `${base}/v1/events/video_midpoint?${query}`,
    videoThirdQuartile: `${base}/v1/events/video_third_quartile?${query}`,
    videoComplete: `${base}/v1/events/video_complete?${query}`
  };
}

function resolveAssetUrl(assetUrl: string, options: DecisionEngineOptions): string {
  if (/^https?:\/\//.test(assetUrl)) {
    return assetUrl;
  }

  const base = (options.assetBaseUrl ?? options.publicBaseUrl).replace(/\/$/, "");
  const normalizedBase = base.replace(/\/\.netlify\/functions\/decision$/, "");
  const normalizedPath = assetUrl.startsWith("/") ? assetUrl : `/${assetUrl}`;

  return `${normalizedBase}${normalizedPath}`;
}

function noFill(
  requestId: string,
  reason: string,
  consideredCampaigns: number,
  eligibleCampaigns: number
): DecisionResult {
  return {
    response: {
      kind: "no_fill",
      requestId,
      reason
    },
    trace: {
      requestId,
      consideredCampaigns,
      eligibleCampaigns,
      noFillReason: reason
    }
  };
}
