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
