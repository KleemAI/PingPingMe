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
