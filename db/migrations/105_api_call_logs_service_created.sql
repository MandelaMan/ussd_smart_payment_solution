-- Logs list filters by service/status and sorts by created_at.
-- (service, status) cannot satisfy that ORDER BY, so switching service
-- walked recent Zoho rows (and their JSON) and the screen stalled.
-- These indexes cover the filter plus the time sort. InnoDB appends the
-- primary key, so the id lookup for one page does not read payload blobs.

ALTER TABLE api_call_logs
  ADD INDEX idx_api_logs_service_created (service, created_at),
  ADD INDEX idx_api_logs_status_created (status, created_at),
  ADD INDEX idx_api_logs_service_status_created (service, status, created_at),
  ALGORITHM=INPLACE, LOCK=NONE;
