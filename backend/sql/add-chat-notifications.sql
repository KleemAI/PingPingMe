ALTER TABLE chat_prefs ADD COLUMN IF NOT EXISTS archived boolean NOT NULL DEFAULT false;
ALTER TABLE chat_prefs ADD COLUMN IF NOT EXISTS muted_until timestamptz;
