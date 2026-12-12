BEGIN;

CREATE TABLE IF NOT EXISTS todo_notes (
  id varchar(40) CONSTRAINT "PK_f26fd65dd3fdc042feb5df75684" PRIMARY KEY,
  owner_id varchar(40) NOT NULL,
  title varchar(200) NOT NULL,
  note text NOT NULL DEFAULT '',
  enc text,
  task_id varchar(40) CONSTRAINT "FK_7b27dff33c1b78c20ad54f9f5c4" REFERENCES tasks (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL
);

ALTER TABLE todo_notes ADD COLUMN IF NOT EXISTS note_html text NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS "IDX_b887182b7117c8bcf1b0796dd8" ON todo_notes (owner_id);
CREATE INDEX IF NOT EXISTS "IDX_7b27dff33c1b78c20ad54f9f5c" ON todo_notes (task_id);

COMMIT;
