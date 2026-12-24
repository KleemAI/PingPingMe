BEGIN;
SET LOCAL lock_timeout = '3s';
ALTER TABLE users ADD COLUMN IF NOT EXISTS p2p_suspended boolean NOT NULL DEFAULT false;
COMMIT;
