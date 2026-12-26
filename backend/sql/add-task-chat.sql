-- Apply before deploying the API when DB_SYNC is off. Existing chats require consent.
BEGIN;
ALTER TABLE personal_chats
  ADD COLUMN IF NOT EXISTS auto_tasks_a boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS auto_tasks_b boolean NOT NULL DEFAULT false;
ALTER TABLE personal_messages ADD COLUMN IF NOT EXISTS task_card jsonb;
COMMIT;
