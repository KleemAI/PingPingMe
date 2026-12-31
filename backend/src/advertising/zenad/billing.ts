// SPDX-License-Identifier: Apache-2.0
/**
 * Metered billing (#8). Turns delivered, *billable* events (valid impressions —
 * IVT-flagged impressions are excluded) into advertiser statements and
 * publisher payouts. Pure functions over a minimal event shape so they can run
 * over either live events or pre-computed rollups.
 */
export interface BillingEvent {
  name: string;
  appId: string;
  campaignId: string;
  metadata?: { bidCpmMicros?: unknown; invalid?: unknown } | undefined;
}

function isBillableImpression(event: BillingEvent): boolean {
  return event.name === "impression" && event.metadata?.invalid !== true;
}

function impressionSpendMicros(event: BillingEvent): number {
  return Number(event.metadata?.bidCpmMicros ?? 0) / 1000;
}

export interface BillableSummary {
  campaignId: string;
  billableImpressions: number;
  clicks: number;
  spendMicros: number;
}

export function summarizeBillable(events: BillingEvent[]): BillableSummary[] {
  const byCampaign = new Map<string, BillableSummary>();
  const get = (id: string): BillableSummary => {
    let row = byCampaign.get(id);
    if (!row) {
      row = { campaignId: id, billableImpressions: 0, clicks: 0, spendMicros: 0 };
      byCampaign.set(id, row);
    }
    return row;
  };
  for (const event of events) {
    if (isBillableImpression(event)) {
      const row = get(event.campaignId);
      row.billableImpressions += 1;
      row.spendMicros += impressionSpendMicros(event);
    } else if (event.name === "click") {
      get(event.campaignId).clicks += 1;
    }
  }
  return [...byCampaign.values()].map((row) => ({ ...row, spendMicros: Math.round(row.spendMicros) }));
}

export interface StatementLineItem {
  campaignId: string;
  billableImpressions: number;
  clicks: number;
  spendMicros: number;
}

export interface AdvertiserStatement {
  advertiserId: string;
  period: string;
  lineItems: StatementLineItem[];
  totalMicros: number;
}

/** Per-advertiser statements; `campaignAdvertiser` maps campaignId -> advertiserId. */
export function buildAdvertiserStatements(
  events: BillingEvent[],
  campaignAdvertiser: Record<string, string>,
  period: string
): AdvertiserStatement[] {
  const byAdvertiser = new Map<string, AdvertiserStatement>();
  for (const summary of summarizeBillable(events)) {
    const advertiserId = campaignAdvertiser[summary.campaignId] ?? "unknown";
    let statement = byAdvertiser.get(advertiserId);
    if (!statement) {
      statement = { advertiserId, period, lineItems: [], totalMicros: 0 };
      byAdvertiser.set(advertiserId, statement);
    }
    statement.lineItems.push(summary);
    statement.totalMicros += summary.spendMicros;
  }
  return [...byAdvertiser.values()].sort((a, b) => b.totalMicros - a.totalMicros);
}

export interface PublisherPayout {
  appId: string;
  grossRevenueMicros: number;
  revShareBps: number;
  payoutMicros: number;
  platformMicros: number;
}

/**
 * Publisher payouts from billable revenue per app. `revShareBps` is the
 * publisher's cut in basis points (e.g. 7000 = 70%); the platform keeps the rest.
 */
export function buildPublisherPayouts(
  events: BillingEvent[],
  revShareBpsByApp: Record<string, number> = {},
  defaultRevShareBps = 7000
): PublisherPayout[] {
  const grossByApp = new Map<string, number>();
  for (const event of events) {
    if (isBillableImpression(event)) {
      grossByApp.set(event.appId, (grossByApp.get(event.appId) ?? 0) + impressionSpendMicros(event));
    }
  }
  return [...grossByApp.entries()].map(([appId, grossRaw]) => {
    const grossRevenueMicros = Math.round(grossRaw);
    const revShareBps = revShareBpsByApp[appId] ?? defaultRevShareBps;
    const payoutMicros = Math.round((grossRevenueMicros * revShareBps) / 10_000);
    return {
      appId,
      grossRevenueMicros,
      revShareBps,
      payoutMicros,
      platformMicros: grossRevenueMicros - payoutMicros
    };
  });
}
