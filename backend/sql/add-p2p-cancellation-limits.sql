BEGIN;
SET LOCAL lock_timeout = '3s';
CREATE TABLE IF NOT EXISTS p2p_cancellation_limits (
  user_id varchar(40) PRIMARY KEY,
  day date NOT NULL,
  count integer NOT NULL,
  strikes integer NOT NULL,
  blocked_until timestamptz
);
COMMIT;
