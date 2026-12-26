-- Run once before deploying the chat shopping menu on databases with schema synchronization disabled.
BEGIN;
ALTER TABLE p2p_profiles ADD COLUMN IF NOT EXISTS shop_bot boolean NOT NULL DEFAULT true;
ALTER TABLE personal_messages ADD COLUMN IF NOT EXISTS shop_card jsonb;
-- Safe to run again on installations that already have personal shop cards.
CREATE TABLE IF NOT EXISTS p2p_shop_sessions (
  buyer_id varchar(40) NOT NULL,
  seller_id varchar(40) NOT NULL,
  message jsonb NOT NULL,
  PRIMARY KEY (buyer_id, seller_id)
);
CREATE TABLE IF NOT EXISTS p2p_shop_messages (
  id varchar(40) PRIMARY KEY,
  seq bigserial NOT NULL,
  buyer_id varchar(40) NOT NULL,
  seller_id varchar(40) NOT NULL,
  author_id varchar(40) NOT NULL,
  text text NOT NULL,
  receipt jsonb,
  created_at timestamptz NOT NULL
);
ALTER TABLE p2p_shop_messages ADD COLUMN IF NOT EXISTS attachments jsonb NOT NULL DEFAULT '[]'::jsonb;
CREATE INDEX IF NOT EXISTS p2p_shop_messages_files ON p2p_shop_messages USING gin (attachments jsonb_path_ops);
CREATE INDEX IF NOT EXISTS p2p_shop_messages_buyer ON p2p_shop_messages (buyer_id, seller_id, seq);
CREATE INDEX IF NOT EXISTS p2p_shop_messages_seller ON p2p_shop_messages (seller_id, buyer_id, seq);
COMMIT;
