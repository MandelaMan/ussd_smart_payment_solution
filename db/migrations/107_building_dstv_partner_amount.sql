-- Per-building DSTV partner payout amount (KES). Used on DSTV partner reports
-- instead of retail package prices. Default matches the historical flat rate.

SET @has_col := (
  SELECT COUNT(*) FROM information_schema.columns
  WHERE table_schema = DATABASE()
    AND table_name = 'buildings'
    AND column_name = 'dstv_partner_amount'
);

SET @sql := IF(
  @has_col = 0,
  'ALTER TABLE buildings
     ADD COLUMN dstv_partner_amount DECIMAL(12,2) NOT NULL DEFAULT 3370.00
       AFTER building_code',
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
