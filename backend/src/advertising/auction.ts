import { reachCeiling } from "./pricing";
import {settings} from "./optimization";
import {campaignTopics} from "./signals";
import { audienceSchema } from "./audience";
import { BadRequestException } from "@nestjs/common";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { env } from "../config/env";
import type { AdCampaign, Placement } from "../database/entities/advertising.entity";
import { adSlotSchema, appSchema, campaignSchema, type Campaign } from "./zenad/core";
import { decideAd, type ViewerHistory } from "./zenad/decision-engine";
import { createZenAdId } from "./zenad/shared";
import { reviewCreative } from "./zenad/moderation";
import { summarizeBillable } from "./zenad/billing";
import type { resolvePromotion } from "./products";
import { reviewReasons, terms } from "./review";

export const placement = z.enum(["all-chats", "announcements", "market"]);
export const campaignPlacements = (row: AdCampaign) => row.campaign.placements ?? [row.placement];
const app = appSchema.parse({
  id: "business-messaging", name: "Business Messaging", slug: "business-messaging",
  supportedResponseFormats: ["openrtb"], supportedCreativeFormats: ["display", "video"],
  createdAt: "2026-01-01T00:00:00.000Z",
});
const slots = placement.options.map(code => adSlotSchema.parse({
  id: code, code, appId: app.id, kind: "feed", allowedFormats: ["display", "video"],
  allowedResponseFormats: ["openrtb"], maxDurationSeconds: 60,
}));

export function parse<T extends z.ZodTypeAny>(schema: T, raw: unknown): z.output<T> {
  const result = schema.safeParse(raw);
  if (result.success) return result.data;
  const error = result.error.issues[0];
  throw new BadRequestException([error.path.join("."), error.message].filter(Boolean).join(" — "));
}

const url = z.string().trim().url().max(2048).refine(value => {
  const u = new URL(value);
  return value.startsWith("https://") && u.protocol === "https:" && !u.username && !u.password &&
    u.hostname.includes(".") && !/^[\d.]+$|\.local$|\.localhost$/i.test(u.hostname);
}, "Use a public HTTPS address");
const money = z.number().positive().max(100000).refine(v => Math.abs(v * 100 - Math.round(v * 100)) < 1e-7,
  "Use at most two decimal places");
export const country = z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, "Use a two-letter country code");
export const input = z.object({
  name: z.string().trim().min(2).max(90),
  optimization:settings.optional(),
  retarget:z.enum(["all","viewers","clickers","cart","contacts","buyers","lookalike"]).optional(),
  audience: audienceSchema.optional(),
  placement: placement.optional(), // Older clients send one placement.
  placements: z.array(placement).min(1).max(placement.options.length)
    .refine(values => new Set(values).size === values.length,"Choose each placement once").optional(),
  assetUrl: url, clickThroughUrl: url,
  mimeType: z.enum(["image/jpeg","image/png","image/webp","image/gif","video/mp4","video/webm"]),
  width: z.number().int().positive().max(8192), height: z.number().int().positive().max(8192),
  durationSeconds: z.number().int().positive().max(60).optional(),
  pricing: z.enum(["manual", "metaReach","benchmark"]).optional(),
  currency:z.enum(["USD","INR"]).optional(), fx:money.optional(), lifetime:money.optional(),
  title:z.string().trim().min(2).max(90).optional(), setName:z.string().trim().min(1).max(80).optional(),
  objective:z.enum(["Awareness","Traffic","Engagement","Leads","Messages","Sales","App promotion"]).optional(),
  bidCpm: money.refine(v => v < 1000, "CPM must be below $1,000"), dailyBudget: money,
  startsAt: z.string().datetime(), endsAt: z.string().datetime(),
  countries: z.array(country).max(100), keywords: z.array(z.string().trim().min(1).max(48).toLowerCase()).max(30),
  device: z.enum(["desktop","mobile","all"]), maxPerDay: z.number().int().min(0).max(10000),
}).strict();

const listingId = z.string().max(40).regex(/^[\w-]+$/);
export const promotionInput = input.omit({name:true,assetUrl:true,clickThroughUrl:true,mimeType:true,durationSeconds:true})
  .extend({productId:listingId,photoId:listingId});

export function createBid(ownerId: string, raw: unknown) {
  return buildBid(ownerId, parse(input, raw));
}

export function createPromotion(bid: z.output<typeof promotionInput>, source: Awaited<ReturnType<typeof resolvePromotion>>) {
  const { product, mimeType, ownerId } = source;
  const row = buildBid(ownerId, {
    ...bid, name:product.title, mimeType:input.shape.mimeType.parse(mimeType),
    assetUrl:"/api/files/"+product.photoId, clickThroughUrl:"bizmsg://p2p/trade/"+product.id,
  },true);
  return {...row, campaign:{...row.campaign, product}};
}

function buildBid(ownerId: string, bid: z.output<typeof input>, internal = false) {
  const placements = bid.placements ?? (bid.placement ? [bid.placement] : []);
  if (!placements.length || (bid.placements && bid.placement))
    throw new BadRequestException("Provide one placement or a list of placements");
  if (Date.parse(bid.endsAt) <= Math.max(Date.now(), Date.parse(bid.startsAt)))
    throw new BadRequestException("End time must be in the future and after the start");
  // One cent per thousand viewers is 10 micros per viewer, or 6 after 40% off.
  const fx=bid.currency==="INR" ? bid.fx : 1;
  if(!fx || fx<1) throw new BadRequestException("INR rate unavailable");
  const requested = Math.floor(Math.round(bid.bidCpm * 100) * (bid.pricing && bid.pricing !== "manual" ? 600 : 1000) / Math.round(fx*100));
  const viewerMicros = Math.min(requested, reachCeiling(bid.currency === "INR" ? fx : undefined));
  const budget=(amount:number)=>Math.floor(Math.round(amount*100)*1e6/Math.round(fx*100));
  if (!viewerMicros || (bid.lifetime && budget(bid.lifetime)<viewerMicros))
    throw new BadRequestException("Increase the bid or lifetime budget to cover a billable view");
  if (budget(bid.dailyBudget) < viewerMicros) throw new BadRequestException("Budget must cover at least one new viewer");
  const format = bid.mimeType.startsWith("video/") ? "video" : "display";
  const asset = { url: bid.assetUrl, mimeType: bid.mimeType, width: bid.width, height: bid.height };
  const blockedDomains = terms(process.env.ZENAD_BLOCKED_DOMAINS);
  const links = internal ? [] : [bid.clickThroughUrl, bid.assetUrl];
  for (const link of links) {
    const host = new URL(link).hostname.toLowerCase().replace(/\.$/, "");
    if (blockedDomains.some(d => host === d || host.endsWith("." + d))) throw new BadRequestException("Blocked domain");
  }
  const review = reviewCreative({
    name: bid.name, format, clickThroughUrl: bid.clickThroughUrl, asset: { ...asset, durationSeconds: bid.durationSeconds },
  }, { requireHttps:!internal, maxDurationSeconds: 60, blockedDomains, bannedTerms: terms(process.env.ZENAD_BANNED_TERMS) });
  if (review.status === "rejected") throw new BadRequestException("Creative rejected — " + review.violations.join(", "));
  const reasons = reviewReasons(bid.name,[...bid.keywords,bid.title??'',bid.setName??''],links,review);
  const status = reasons.length ? "draft" as const : "active" as const;
  const id = createZenAdId("camp");
  const campaign = campaignSchema.parse({
    id, advertiserId: ownerId, appIds: [app.id], name: bid.name, status, priority: 50,
    bidCpmMicros: viewerMicros * 1000, dailyBudgetMicros: budget(bid.dailyBudget), lifetimeBudgetMicros:bid.lifetime ? budget(bid.lifetime):undefined,
    billingModel: "cpm", startsAt: bid.startsAt, endsAt: bid.endsAt,
    targeting: { keywords: bid.keywords, countries: bid.countries, devices: bid.device === "all" ? [] : [bid.device] },
    frequencyCap: bid.maxPerDay ? { maxImpressions: bid.maxPerDay, windowHours: 24 } : undefined,
    creatives: [{ id: createZenAdId("crt"), campaignId: id, format, name: bid.name,
      asset, clickThroughUrl: bid.clickThroughUrl, weight: 5, durationSeconds: bid.durationSeconds }],
  });
  // Keep one campaign ID for the wallet, daily spend, review and frequency cap.
  return { id, ownerId, placement: placements[0], status, campaign: {...campaign,optimization:bid.optimization,retarget:bid.retarget,audience:bid.audience,placements,reviewReasons:reasons, title:bid.title,objective:bid.objective,setName:bid.setName,currency:bid.currency,fx,pricing:bid.pricing,reference:bid.bidCpm} };
}

// Use ZenAd's rate calculation only for the first confirmed view per account and campaign.
export function price(c: Campaign) {
  return summarizeBillable([{ name: "impression", appId: app.id, campaignId: c.id,
    metadata: { bidCpmMicros: c.bidCpmMicros } }])[0].spendMicros;
}

export interface Candidate extends ViewerHistory {
  row: AdCampaign; customPace?:boolean;
  balance: number;
  spent: number; lifetimeSpent?: number; rank?:number;
}

export async function auction(slot: Placement, viewer: { id: string; country?: string; device: string },
  interests: string[], candidates: Candidate[], now: Date, context?:string) {
  const viewerHistory = new Map<string, ViewerHistory>();
  const campaigns = candidates.flatMap(({ row, balance, spent, lifetimeSpent=0, views, lastSeenMs,customPace }) => {
    const c = row.campaign;
    // Filter changes use an inline placement. Avoid repeating unrelated broad ads.
    if(context&&!c.targeting.keywords.includes(context)&&!c.audience?.categories?.includes(context))return [];
    const remainingDailyBudgetMicros = c.dailyBudgetMicros! - spent;
    if (row.ownerId === viewer.id || !campaignPlacements(row).includes(slot) || row.status !== "active" ||
        Math.min(balance, remainingDailyBudgetMicros,(c.lifetimeBudgetMicros??Infinity)-lifetimeSpent) < price(c)) return [];
    viewerHistory.set(c.id, { views, lastSeenMs });
    return [{ ...c, status: row.status, remainingDailyBudgetMicros:customPace?undefined:remainingDailyBudgetMicros }];
  });
  const { response } = await decideAd({
    id: createZenAdId("req"), appId: app.id, slotCode: slot, responseFormat: "openrtb",
    user: viewer, content: { keywords: interests },
  }, { app, slots, campaigns }, {
    publicBaseUrl: "/api/v1/advertising", clock: { now: () => now },
    viewerHistory,rank:new Map(candidates.filter(c=>c.rank!==undefined).map(c=>[c.row.id,c.rank!])),
    frequencyCapStore: {
      async getImpressionCount(_, id) { return viewerHistory.get(id)?.views ?? 0; },
      // Only the confirmed display is written to PostgreSQL.
      async recordImpression() {},
    },
  });
  if (response.kind === "no_fill") return null;
  const winner = campaigns.find(c => c.id === response.campaignId)!;
  const creative = winner.creatives.find(c => c.id === response.creativeId)!;
  // Receipt expiry uses the API clock on both issue and verification.
  const ticket = sign(viewer.id, winner.id, response.impressionId, Date.now(),creative.id,price(winner));
  const a=winner.audience;
  const reasons=[
    winner.retarget==="lookalike"?"shopping patterns similar to this seller’s customers":(winner.retarget&&winner.retarget!=="all")&&"previous activity with this seller",
    (winner.targeting.countries.length||a?.cities?.length||a?.states?.length||a?.area)&&"location",
    (a?.gender||a?.minAge||a?.maxAge)&&"profile preferences",
    a?.languages?.length&&"language",
    (a?.categories?.length||winner.targeting.keywords.length)&&"interests",
    (winner.targeting.devices.length||a?.os)&&"device"
  ].filter(Boolean);
  const why=context?"This ad matches the current marketplace topic ("+context+").":reasons.length?"This ad matched your "+reasons.join(", ")+".":"The advertiser selected this placement for a broad audience.";
  return { why,topic:context??campaignTopics(winner)[0],id: response.impressionId, ticket, name: creative.name ?? winner.name, format: creative.format, product:winner.product,
    assetUrl: creative.asset.url, url: creative.clickThroughUrl };
}

// No price, advertiser ID or viewer identity is trusted from a client.
function sign(viewer: string, campaign: string, impression: string, issued: number,creative?:string,cost?:number) {
  const value = (creative?[campaign,impression,issued,creative,cost]:[campaign,impression,issued]).join(".");
  const mac = createHmac("sha256", env.jwtSecret).update("ad-display/v1:" + viewer + ":" + value).digest("base64url");
  return value + "." + mac;
}

export function verifyTicket(viewer: string, ticket: string, click: boolean) {
  const parts=ticket.split(".");
  const [campaignId,id,time]=parts;
  const creativeId=parts.length===6?parts[3]:undefined;
  const quoted=creativeId?Number(parts[4]):undefined;
  const issued = Number(time);
  const expected = sign(viewer, campaignId, id, issued,creativeId,quoted);
  if (!Number.isSafeInteger(issued) || Date.now() - issued > (click ? 86400000 : 120000) ||
      issued > Date.now() + 10000 || Buffer.byteLength(expected) !== Buffer.byteLength(ticket) ||
      !timingSafeEqual(Buffer.from(expected), Buffer.from(ticket))) {
    throw new BadRequestException("Invalid or expired ad receipt");
  }
  return { campaignId, id,creativeId,quoted,issued };
}
