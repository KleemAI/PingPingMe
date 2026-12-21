-- Previously registered customers keep signing in. Only a proven address is eligible for email recovery.
BEGIN;
SET LOCAL lock_timeout = '3s';
ALTER TABLE users ADD COLUMN IF NOT EXISTS recovery_email varchar(200);
COMMIT;
