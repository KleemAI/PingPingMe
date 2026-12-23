BEGIN;
SET LOCAL lock_timeout = '3s';
ALTER TABLE p2p_orders ADD COLUMN IF NOT EXISTS payment_extension_hours smallint NOT NULL DEFAULT 0;
COMMIT;
