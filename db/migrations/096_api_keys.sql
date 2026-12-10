-- API keys for the versioned agent API (/api/v1).
-- The secret is never stored. key_hash is SHA-256 of the full token.
-- key_prefix is the lookup id shown in the admin UI (slx_live_ / slx_test_).

CREATE TABLE IF NOT EXISTS api_keys (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name VARCHAR(80) NOT NULL,
  description VARCHAR(400) NULL,
  key_prefix VARCHAR(32) NOT NULL,
  key_hash CHAR(64) NOT NULL,
  owner_user_id BIGINT UNSIGNED NOT NULL,
  created_by BIGINT UNSIGNED NULL,
  scopes JSON NOT NULL,
  allowed_ips JSON NULL,
  rate_limit_per_minute INT UNSIGNED NOT NULL DEFAULT 60,
  expires_at DATETIME NULL,
  revoked_at DATETIME NULL,
  last_used_at DATETIME NULL,
  last_used_ip VARCHAR(64) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_api_keys_prefix (key_prefix),
  KEY idx_api_keys_owner (owner_user_id),
  KEY idx_api_keys_created_by (created_by),
  CONSTRAINT fk_api_keys_owner
    FOREIGN KEY (owner_user_id) REFERENCES admin_users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
