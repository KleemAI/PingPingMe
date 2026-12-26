-- Apply before deploying the API when DB_SYNC is disabled.
CREATE TABLE IF NOT EXISTS p2p_cart_items (
  buyer_id varchar(40) NOT NULL,
  ad_id varchar(40) NOT NULL,
  plan_id varchar(40) NOT NULL,
  seller_id varchar(40) NOT NULL,
  qty integer NOT NULL CHECK (qty > 0),
  PRIMARY KEY (buyer_id, ad_id, plan_id)
);
