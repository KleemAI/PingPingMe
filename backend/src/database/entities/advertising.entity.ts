import { reachCeiling } from "../../advertising/pricing";
import type { Learning, Signals, Scores } from "../../advertising/signals";
import type { Profile, Saved, Audience } from "../../advertising/audience";
import { Column, Entity, Index, PrimaryColumn } from "typeorm";
import type { Campaign } from "../../advertising/zenad/core";
import type { Promotion } from "../../advertising/products";
import { decimal } from "../transformers";

const money = { type: "bigint" as const, transformer: decimal };
const owner = { type: "varchar" as const, length: 40 };
export type Placement = "all-chats" | "announcements" | "market";

@Entity("ad_advertisers")
export class Advertiser {
  @PrimaryColumn(owner) userId: string;
  @Column() company: string;
  @Column({ type: "varchar" }) status: "pending" | "approved" | "rejected";
  @Column({ ...money, default: 0 }) balanceMicros: number;
}

@Entity("ad_preferences")
export class AdPreferences {
  @PrimaryColumn(owner) userId: string;
  @Column({type:"jsonb",default:()=>"'{}'"}) profile: Profile;
  @Column({type:"jsonb",default:()=>"'[]'"}) saved: Saved[];
  @Column({ default: "" }) country: string;
  @Column({type:"jsonb",default:()=>"'{}'"}) learning:Learning;
  @Column({default:false}) automatic:boolean;
  @Column({type:"jsonb",default:()=>"'{}'"}) signals:Signals;
  @Column({type:"jsonb",default:()=>"'{}'"}) scores:Scores;
  @Column({ default: false }) personalized: boolean;
  @Column({ type: "text", array: true, default: "{}" }) interests: string[];
}

@Entity("ad_rates")
export class AdRates {
  @PrimaryColumn() id: string;
  @Column("jsonb") rates: { inr: number; benchmark: number };
}

@Entity("ad_campaigns")
@Index(["placement", "status"])
export class AdCampaign {
  @PrimaryColumn() id: string;
  @Index() @Column(owner) ownerId: string;
  @Column({ type: "varchar" }) placement: Placement;
  @Column({ type: "varchar" }) status: "draft" | "active" | "paused" | "rejected" | "ended";
  @Column({ type: "jsonb", transformer: {
    to: (campaign: AdCampaign["campaign"]) => campaign,
    from: (campaign: AdCampaign["campaign"]) => {
      if (!campaign) return campaign;
      // Limit old bids on read without changing any recorded spend.
      const cap = reachCeiling(campaign.currency === "INR" ? campaign.fx : undefined) * 1000;
      if (campaign.bidCpmMicros <= cap) return campaign;
      const reference = campaign.reference ?? campaign.bidCpmMicros * (campaign.fx ?? 1) / 1e6;
      return {...campaign, reference, bidCpmMicros:cap};
    },
  } }) campaign: Campaign & { optimization?:import("../../advertising/optimization").Settings; retarget?:string; audience?: Audience; groupId?: string; title?: string; objective?: string; setName?: string;
    currency?: "INR"|"USD"; fx?: number; pricing?: string; reference?: number;
    placements?: Placement[]; product?: Promotion; mediaFrames?:number; reviewReasons?: string[] };
  @Column({ type: "timestamptz", default: () => "CURRENT_TIMESTAMP" }) created: Date;
}

@Entity("ad_impressions")
@Index("ad_product_touch",["viewerId","listingId","seen"])
@Index(["campaignId", "seen"])
@Index(["viewerId", "campaignId", "seen"])
export class AdImpression {
  @Column({type:"boolean",nullable:true}) prepaid:boolean|null;
  @Column({type:"varchar",nullable:true}) creativeId:string|null;
  @PrimaryColumn() id: string;
  @Column({type:"timestamptz",nullable:true}) clickedAt:Date|null;
  @Column({...owner,nullable:true}) listingId:string|null;
  @Column() campaignId: string;
  @Column(owner) viewerId: string;
  @Column(money) costMicros: number;
  @Column({ type: "timestamptz" }) seen: Date;
  @Column({type:"varchar",nullable:true}) feedback:string|null;
  @Column({default:false}) reported:boolean;
  @Column({ type: "boolean", default: false }) clicked: boolean;
}

// A unique Stripe Checkout Session ID makes retries and duplicate callbacks safe.
@Entity("ad_payments")
export class AdPayment {
  @PrimaryColumn() id: string;
  @Index() @Column(owner) ownerId: string;
  @Column(money) amountMicros: number;
  @Column({ type: "timestamptz", default: () => "CURRENT_TIMESTAMP" }) credited: Date;
}

@Entity("ad_conversions")
@Index("ad_conversion_history",["buyer","at"])
@Index("ad_conversion_stats",["campaign","kind"])
export class AdConversion {
  @Index("ad_receipt") @Column({type:"varchar",nullable:true}) receipt:string|null;
  @PrimaryColumn() id:string;
  @Column({...owner,nullable:true}) buyer:string|null;
  @Column(owner) seller:string;
  @Column({...owner,nullable:true}) listing:string|null;
  @Column() kind:string;
  @Column({type:"timestamptz"}) at:Date;
  @Column({type:"varchar",nullable:true}) campaign:string|null;
  @Column({type:"varchar",nullable:true}) attribution:string|null;
  @Column({type:"numeric",precision:16,scale:2,default:0,transformer:decimal}) amount:number;
  @Column({type:"varchar",nullable:true}) topic:string|null;
}

@Entity("ad_traffic")
@Index("ad_traffic_recent",["at"])
@Index("ad_traffic_viewer",["viewer","at"])
@Index("ad_traffic_campaign",["campaign","kind","at"])
@Index("ad_traffic_receipt",["receipt"])
export class AdTraffic {
  @PrimaryColumn() id:string;
  @Column() viewer:string;
  @Column({type:"varchar",nullable:true}) campaign:string|null;
  @Column({type:"varchar",nullable:true}) receipt:string|null;
  @Column() kind:string;
  @Column() reason:string;
  @Column({default:"pending"}) state:string;
  @Column({type:"varchar",nullable:true}) network:string|null;
  @Column({type:"timestamptz",default:()=>"clock_timestamp()"}) at:Date;
  @Column({type:"varchar",nullable:true}) reviewer:string|null;
  @Column({type:"timestamptz",nullable:true}) resolved:Date|null;
  @Column({...money,default:0}) amount:number;
  @Column({type:"jsonb",nullable:true}) snapshot:Record<string,unknown>|null;
}
