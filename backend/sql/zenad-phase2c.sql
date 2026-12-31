ALTER TABLE ad_preferences ADD COLUMN IF NOT EXISTS learning jsonb NOT NULL DEFAULT '{}';
ALTER TABLE ad_impressions ADD COLUMN IF NOT EXISTS feedback varchar, ADD COLUMN IF NOT EXISTS reported boolean NOT NULL DEFAULT false;
