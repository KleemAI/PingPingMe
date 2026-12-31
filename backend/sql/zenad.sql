-- Add ZenAd tables once when DB_SYNC is off.
BEGIN;
CREATE TABLE "ad_advertisers" ("userId" character varying(40) NOT NULL, "company" character varying NOT NULL, "status" character varying NOT NULL, "balanceMicros" bigint NOT NULL DEFAULT '0', CONSTRAINT "PK_3964c3b5deb5cfcebd009c801e4" PRIMARY KEY ("userId"));
CREATE TABLE "ad_preferences" ("userId" character varying(40) NOT NULL, "country" character varying NOT NULL DEFAULT '', "personalized" boolean NOT NULL DEFAULT false, "interests" text array NOT NULL DEFAULT '{}', CONSTRAINT "PK_2db3a603f45d66193c62f8d1510" PRIMARY KEY ("userId"));
CREATE TABLE "ad_campaigns" ("id" character varying NOT NULL, "ownerId" character varying(40) NOT NULL, "placement" character varying NOT NULL, "status" character varying NOT NULL, "campaign" jsonb NOT NULL, "created" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_7877713eb87f782dd190eed85a7" PRIMARY KEY ("id"));
CREATE INDEX "IDX_f7bd42d2c90a141c838a8cdd6a" ON "ad_campaigns" ("ownerId") ;
CREATE INDEX "IDX_0ea2a6a8240829fb8018c12dc2" ON "ad_campaigns" ("placement", "status") ;
CREATE TABLE "ad_impressions" ("id" character varying NOT NULL, "campaignId" character varying NOT NULL, "viewerId" character varying(40) NOT NULL, "costMicros" bigint NOT NULL, "seen" TIMESTAMP WITH TIME ZONE NOT NULL, "clicked" boolean NOT NULL DEFAULT false, CONSTRAINT "PK_ad356010daa7d91573d88697097" PRIMARY KEY ("id"));
CREATE INDEX "IDX_cf9022d21053b4281d3994d63e" ON "ad_impressions" ("viewerId", "campaignId", "seen") ;
CREATE INDEX "IDX_d893d1ed9a2fbaae43577e032b" ON "ad_impressions" ("campaignId", "seen") ;
CREATE TABLE "ad_payments" ("id" character varying NOT NULL, "ownerId" character varying(40) NOT NULL, "amountMicros" bigint NOT NULL, "credited" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_4e61d3bb0a8e72fcfea748d2b59" PRIMARY KEY ("id"));
CREATE INDEX "IDX_f0253e8d945d60e7b1d99ef700" ON "ad_payments" ("ownerId") ;
COMMIT;

CREATE TABLE IF NOT EXISTS ad_rates (id varchar PRIMARY KEY, rates jsonb NOT NULL);

ALTER TABLE ad_preferences ADD COLUMN IF NOT EXISTS profile jsonb NOT NULL DEFAULT '{}', ADD COLUMN IF NOT EXISTS saved jsonb NOT NULL DEFAULT '[]';
ALTER TABLE ad_preferences
  ADD COLUMN IF NOT EXISTS automatic boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS signals jsonb NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS scores jsonb NOT NULL DEFAULT '{}';
ALTER TABLE ad_preferences ADD COLUMN IF NOT EXISTS learning jsonb NOT NULL DEFAULT '{}';
ALTER TABLE ad_impressions ADD COLUMN IF NOT EXISTS feedback varchar, ADD COLUMN IF NOT EXISTS reported boolean NOT NULL DEFAULT false;

ALTER TABLE ad_impressions ADD COLUMN IF NOT EXISTS "clickedAt" timestamptz,
 ADD COLUMN IF NOT EXISTS "listingId" varchar(40);
CREATE INDEX IF NOT EXISTS ad_product_touch ON ad_impressions ("viewerId","listingId",seen);
CREATE TABLE IF NOT EXISTS ad_conversions (
 id varchar PRIMARY KEY, buyer varchar(40), seller varchar(40) NOT NULL,
 listing varchar(40), kind varchar NOT NULL, at timestamptz NOT NULL,
 campaign varchar, attribution varchar, amount numeric(16,2) NOT NULL DEFAULT 0,
 topic varchar
);
CREATE INDEX IF NOT EXISTS ad_conversion_history ON ad_conversions (buyer, at);
CREATE INDEX IF NOT EXISTS ad_conversion_stats ON ad_conversions (campaign, kind);

ALTER TABLE ad_impressions ADD COLUMN IF NOT EXISTS "creativeId" varchar;

ALTER TABLE ad_impressions ADD COLUMN IF NOT EXISTS prepaid boolean;
ALTER TABLE ad_conversions ADD COLUMN IF NOT EXISTS receipt varchar;
CREATE INDEX IF NOT EXISTS ad_receipt ON ad_conversions(receipt);
CREATE TABLE IF NOT EXISTS ad_traffic (
 id varchar PRIMARY KEY, viewer varchar NOT NULL, campaign varchar, receipt varchar,
 kind varchar NOT NULL, reason varchar NOT NULL, state varchar NOT NULL DEFAULT 'pending',
 network varchar, at timestamptz NOT NULL DEFAULT clock_timestamp(), reviewer varchar,
 resolved timestamptz, amount bigint NOT NULL DEFAULT 0, snapshot jsonb
);
CREATE INDEX IF NOT EXISTS ad_traffic_recent ON ad_traffic(at);
CREATE INDEX IF NOT EXISTS ad_traffic_viewer ON ad_traffic(viewer,at);
CREATE INDEX IF NOT EXISTS ad_traffic_campaign ON ad_traffic(campaign,kind,at);
CREATE INDEX IF NOT EXISTS ad_traffic_receipt ON ad_traffic(receipt);
