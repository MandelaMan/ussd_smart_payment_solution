-- Permanent Startlyx / media-server user id for Apartonet IPTV accounts.
-- Distinct from indefinite_pause_iptv_user_id (pause-only reconnect handle).
ALTER TABLE customers
  ADD COLUMN iptv_user_id VARCHAR(64) NULL AFTER indefinite_pause_iptv_user_id;

CREATE INDEX idx_customers_iptv_user_id ON customers (iptv_user_id);
