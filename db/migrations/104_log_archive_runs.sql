-- History of operational-log archives (API calls, login audits, webhook events).
-- The rows themselves live in logs/archive as gzip JSONL, not in these columns.

CREATE TABLE IF NOT EXISTS log_archive_runs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  table_name VARCHAR(64) NOT NULL,
  cutoff_at DATETIME NOT NULL,
  rows_archived INT UNSIGNED NOT NULL DEFAULT 0,
  files_json JSON NULL,
  started_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  finished_at TIMESTAMP NULL,
  error_message TEXT NULL,
  PRIMARY KEY (id),
  KEY idx_log_archive_runs_table (table_name, started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
