-- Existing ZenAd installations with DB_SYNC disabled. Safe to reapply.
CREATE TABLE IF NOT EXISTS ad_rates (id varchar PRIMARY KEY, rates jsonb NOT NULL);
