// SPDX-License-Identifier: Apache-2.0
// Modified for Business Messaging. See README.md for changes from ZenAd.
import { z } from "zod";

export const adFormatSchema = z.enum(["display", "video"]);
export const responseFormatSchema = z.enum(["json", "vast", "openrtb"]);
export const slotKindSchema = z.enum(["banner", "native", "feed", "preroll", "midroll", "postroll"]);
export const deviceTypeSchema = z.enum(["desktop", "mobile", "tablet", "tv", "unknown"]);
export const campaignStatusSchema = z.enum(["draft", "scheduled", "active", "paused", "ended"]);
export const billingModelSchema = z.enum(["cpm", "cpc", "flat"]);
export const exchangeAdapterKindSchema = z.enum(["mock", "openrtb", "native-bridge", "server-bridge", "custom"]);
export const attestationProviderKindSchema = z.enum(["play-integrity", "device-check", "web-behavioral", "custom"]);
export const bridgeModeSchema = z.enum(["none", "native", "server"]);
export const backfillKindSchema = z.enum(["house", "zenad-decision", "network-sdk", "custom"]);

export const secretRefSchema = z
  .object({
    name: z.string().regex(/^[A-Z][A-Z0-9_]*$/, "Secret references must be uppercase names, not raw secret values."),
    description: z.string().optional(),
    required: z.boolean().default(true)
  })
  .strict();

export const targetingSchema = z
  .object({
    countries: z.array(z.string().length(2)).default([]),
    genres: z.array(z.string()).default([]),
    keywords: z.array(z.string()).default([]),
    devices: z.array(deviceTypeSchema).default([]),
    segments: z.array(z.string()).default([]),
    minVideoDurationSeconds: z.number().int().positive().optional(),
    maxVideoDurationSeconds: z.number().int().positive().optional()
  })
  .strict();

export const appSchema = z
  .object({
    id: z.string().min(1),
    slug: z.string().min(1),
    name: z.string().min(1),
    allowedOrigins: z.array(z.string().url()).default([]),
    supportedResponseFormats: z.array(responseFormatSchema).min(1),
    supportedCreativeFormats: z.array(adFormatSchema).min(1),
    createdAt: z.string().datetime()
  })
  .strict();

export const adSlotSchema = z
  .object({
    id: z.string().min(1),
    appId: z.string().min(1),
    code: z.string().min(1),
    kind: slotKindSchema,
    allowedFormats: z.array(adFormatSchema).min(1),
    allowedResponseFormats: z.array(responseFormatSchema).min(1),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
    minDurationSeconds: z.number().int().positive().optional(),
    maxDurationSeconds: z.number().int().positive().optional(),
    floorCpmMicros: z.number().int().nonnegative().default(0),
    enabled: z.boolean().default(true)
  })
  .strict();

export const assetUrlSchema = z.union([
  z.string().url(),
  z.string().regex(/^\/[^\s]*$/, "Asset URL must be absolute or root-relative.")
]);

export const creativeAssetSchema = z
  .object({
    url: assetUrlSchema,
    mimeType: z.string().min(1),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
    bitrate: z.number().int().positive().optional(),
    delivery: z.enum(["progressive", "streaming"]).optional()
  })
  .strict();

export const creativeSchema = z
  .object({
    id: z.string().min(1),
    campaignId: z.string().min(1),
    format: adFormatSchema,
    name: z.string().min(1),
    clickThroughUrl: z.string().url(),
    asset: creativeAssetSchema,
    durationSeconds: z.number().int().positive().optional(),
    vastTemplateId: z.string().min(1).optional(),
    companionCreativeIds: z.array(z.string()).default([]),
    weight: z.number().int().positive().default(1),
    enabled: z.boolean().default(true)
  })
  .strict();

export const campaignSchema = z
  .object({
    id: z.string().min(1),
    advertiserId: z.string().min(1),
    appIds: z.array(z.string().min(1)).min(1),
    name: z.string().min(1),
    status: campaignStatusSchema,
    priority: z.number().int().min(0).max(1000),
    bidCpmMicros: z.number().int().nonnegative(),
    billingModel: billingModelSchema,
    startsAt: z.string().datetime(),
    endsAt: z.string().datetime().optional(),
    targeting: targetingSchema.default({}),
    dailyBudgetMicros: z.number().int().positive().optional(),
    lifetimeBudgetMicros: z.number().int().positive().optional(),
    winNoticeUrl: z.string().url().optional(),
    lossNoticeUrl: z.string().url().optional(),
    frequencyCap: z
      .object({
        maxImpressions: z.number().int().positive(),
        windowHours: z.number().int().positive().default(24)
      })
      .optional(),
    creatives: z.array(creativeSchema).default([])
  })
  .strict();

export const adRequestSchema = z
  .object({
    id: z.string().min(1),
    appId: z.string().min(1),
    slotCode: z.string().min(1),
    responseFormat: responseFormatSchema,
    pageUrl: z.string().url().optional(),
    referrer: z.string().url().optional(),
    user: z
      .object({
        id: z.string().optional(),
        ip: z.string().optional(),
        userAgent: z.string().optional(),
        country: z.string().length(2).optional(),
        device: deviceTypeSchema.default("unknown"),
        segments: z.array(z.string()).default([])
      })
      .strict()
      .default({}),
    content: z
      .object({
        id: z.string().optional(),
        title: z.string().optional(),
        genres: z.array(z.string()).default([]),
        keywords: z.array(z.string()).default([]),
        durationSeconds: z.number().int().positive().optional()
      })
      .strict()
      .default({}),
    privacy: z
      .object({
        gdprApplies: z.boolean().default(false),
        consentString: z.string().optional(),
        doNotSell: z.boolean().default(false),
        limitAdTracking: z.boolean().default(false)
      })
      .strict()
      .default({})
  })
  .strict();

export const publisherAccountMappingSchema = z
  .object({
    appId: z.string().min(1),
    publisherId: z.string().min(1),
    placementId: z.string().min(1).optional(),
    sellerId: z.string().min(1).optional(),
    adsTxtAccountId: z.string().min(1).optional()
  })
  .strict();

export const exchangeAdapterConfigSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    kind: exchangeAdapterKindSchema,
    enabled: z.boolean().default(true),
    endpointUrl: z.string().url().optional(),
    supportedFormats: z.array(adFormatSchema).min(1),
    timeoutMs: z.number().int().positive().max(5000),
    netRevenueShareBps: z.number().int().min(0).max(10000).default(10000),
    requiresPrivateCredentials: z.boolean().default(false),
    credentialRefs: z.array(secretRefSchema).default([]),
    publisherAccounts: z.array(publisherAccountMappingSchema).default([])
  })
  .strict()
  .superRefine((value, context) => {
    if (value.requiresPrivateCredentials && value.kind !== "native-bridge" && value.kind !== "server-bridge") {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Adapters requiring private credentials must use a native or server bridge.",
        path: ["kind"]
      });
    }
  });

export const attestationProviderConfigSchema = z
  .object({
    id: z.string().min(1),
    provider: attestationProviderKindSchema,
    enabled: z.boolean().default(true),
    bridgeMode: bridgeModeSchema,
    credentialRefs: z.array(secretRefSchema).default([])
  })
  .strict();

export const blacklistRegistryConfigSchema = z
  .object({
    id: z.string().min(1),
    url: z.string().url(),
    version: z.string().min(1),
    checksumSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    refreshTtlSeconds: z.number().int().positive().default(86400)
  })
  .strict();

export const backfillRuleSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    kind: backfillKindSchema,
    priority: z.number().int().min(0).max(1000),
    slotCodes: z.array(z.string().min(1)).default([]),
    adapterId: z.string().min(1).optional(),
    endpointUrl: z.string().url().optional(),
    creativeUrl: assetUrlSchema.optional(),
    clickThroughUrl: z.string().url().optional()
  })
  .strict();

export const federatedFraudPolicySchema = z
  .object({
    degradeThreshold: z.number().min(0).max(100).default(45),
    blockThreshold: z.number().min(0).max(100).default(75),
    requireAttestation: z.boolean().default(false)
  })
  .strict();

export const federatedAuctionConfigSchema = z
  .object({
    appId: z.string().min(1),
    enabled: z.boolean().default(true),
    auctionTimeoutMs: z.number().int().positive().max(5000).default(800),
    floorCpmMicros: z.number().int().nonnegative().default(0),
    // ZenAd's advertising-system domain. When set, ZenAd appends a SupplyChain
    // node to outbound bid requests so downstream demand can trace the path.
    supplyChainAsi: z.string().min(1).optional(),
    fraudPolicy: federatedFraudPolicySchema.default({}),
    exchanges: z.array(exchangeAdapterConfigSchema).default([]),
    attestationProviders: z.array(attestationProviderConfigSchema).default([]),
    blacklistRegistries: z.array(blacklistRegistryConfigSchema).default([]),
    backfillRules: z.array(backfillRuleSchema).default([])
  })
  .strict()
  .superRefine((value, context) => {
    if (value.fraudPolicy.degradeThreshold >= value.fraudPolicy.blockThreshold) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Fraud degrade threshold must be lower than block threshold.",
        path: ["fraudPolicy", "degradeThreshold"]
      });
    }
  });

export const displayAdResponseSchema = z
  .object({
    kind: z.literal("display"),
    requestId: z.string(),
    impressionId: z.string(),
    campaignId: z.string(),
    creativeId: z.string(),
    imageUrl: z.string().url(),
    clickThroughUrl: z.string().url(),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional(),
    trackers: z.object({
      impression: z.string().url(),
      click: z.string().url()
    })
  })
  .strict();

export const vastAdResponseSchema = z
  .object({
    kind: z.literal("vast"),
    requestId: z.string(),
    impressionId: z.string(),
    campaignId: z.string(),
    creativeId: z.string(),
    vastXml: z.string()
  })
  .strict();

export const noFillResponseSchema = z
  .object({
    kind: z.literal("no_fill"),
    requestId: z.string(),
    reason: z.string()
  })
  .strict();

export const decisionResponseSchema = z.discriminatedUnion("kind", [
  displayAdResponseSchema,
  vastAdResponseSchema,
  noFillResponseSchema
]);

export const federatedAuctionResultSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("bid"),
      requestId: z.string(),
      exchangeId: z.string(),
      bidId: z.string(),
      priceCpmMicros: z.number().int().nonnegative(),
      netCpmMicros: z.number().int().nonnegative(),
      creativeMarkup: z.string(),
      clickThroughUrl: z.string().url().optional(),
      trace: z.array(z.string())
    })
    .strict(),
  z
    .object({
      kind: z.literal("backfill"),
      requestId: z.string(),
      ruleId: z.string(),
      name: z.string(),
      trace: z.array(z.string())
    })
    .strict(),
  z
    .object({
      kind: z.literal("blocked"),
      requestId: z.string(),
      fraudScore: z.number().min(0).max(100),
      reason: z.string(),
      trace: z.array(z.string())
    })
    .strict(),
  z
    .object({
      kind: z.literal("no_fill"),
      requestId: z.string(),
      reason: z.string(),
      trace: z.array(z.string())
    })
    .strict()
]);

export type AdFormat = z.infer<typeof adFormatSchema>;
export type ResponseFormat = z.infer<typeof responseFormatSchema>;
export type SlotKind = z.infer<typeof slotKindSchema>;
export type DeviceType = z.infer<typeof deviceTypeSchema>;
export type ExchangeAdapterKind = z.infer<typeof exchangeAdapterKindSchema>;
export type AttestationProviderKind = z.infer<typeof attestationProviderKindSchema>;
export type BridgeMode = z.infer<typeof bridgeModeSchema>;
export type BackfillKind = z.infer<typeof backfillKindSchema>;
export type SecretRef = z.infer<typeof secretRefSchema>;
export type Targeting = z.infer<typeof targetingSchema>;
export type ZenAdApp = z.infer<typeof appSchema>;
export type AdSlot = z.infer<typeof adSlotSchema>;
export type Creative = z.infer<typeof creativeSchema>;
export type Campaign = z.infer<typeof campaignSchema>;
export type AdRequest = z.infer<typeof adRequestSchema>;
export type PublisherAccountMapping = z.infer<typeof publisherAccountMappingSchema>;
export type ExchangeAdapterConfig = z.infer<typeof exchangeAdapterConfigSchema>;
export type AttestationProviderConfig = z.infer<typeof attestationProviderConfigSchema>;
export type BlacklistRegistryConfig = z.infer<typeof blacklistRegistryConfigSchema>;
export type BackfillRule = z.infer<typeof backfillRuleSchema>;
export type FederatedAuctionConfig = z.infer<typeof federatedAuctionConfigSchema>;
export type DisplayAdResponse = z.infer<typeof displayAdResponseSchema>;
export type VastAdResponse = z.infer<typeof vastAdResponseSchema>;
export type NoFillResponse = z.infer<typeof noFillResponseSchema>;
export type DecisionResponse = z.infer<typeof decisionResponseSchema>;
export type FederatedAuctionResult = z.infer<typeof federatedAuctionResultSchema>;

export interface InventorySnapshot {
  app: ZenAdApp;
  slots: readonly AdSlot[];
  campaigns: readonly Campaign[];
}
