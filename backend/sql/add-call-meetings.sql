-- For deployments without TypeORM synchronization. Never stores LiveKit credentials.
CREATE TABLE IF NOT EXISTS call_meetings (
  code varchar(48) PRIMARY KEY,
  owner varchar(40) NOT NULL,
  call_id varchar(40),
  title varchar(70) NOT NULL,
  media varchar(5) NOT NULL,
  starts timestamptz NOT NULL,
  expires timestamptz NOT NULL,
  reminded boolean NOT NULL DEFAULT false,
  subscribers jsonb NOT NULL DEFAULT '[]'::jsonb
);
CREATE INDEX IF NOT EXISTS call_meetings_owner ON call_meetings(owner);
CREATE INDEX IF NOT EXISTS call_meetings_expires ON call_meetings(expires);
