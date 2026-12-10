-- Same category, plan, and billing period can exist more than once in a
-- building when speed or extra bandwidth differs.

SET @uk_variant := (
  SELECT COUNT(*) FROM information_schema.statistics
  WHERE table_schema = DATABASE()
    AND table_name = 'products'
    AND index_name = 'uk_product_building_variant'
);
SET @sql := IF(
  @uk_variant > 0,
  'ALTER TABLE products DROP INDEX uk_product_building_variant',
  'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

ALTER TABLE products
  ADD UNIQUE KEY uk_product_building_variant (
    plan_variant_id, building_id, premise_type, mbps, extra_bandwidth
  );

SET @uk_name := (
  SELECT COUNT(*) FROM information_schema.statistics
  WHERE table_schema = DATABASE()
    AND table_name = 'products'
    AND index_name = 'uk_product_variant'
);
SET @sql := IF(
  @uk_name > 0,
  'ALTER TABLE products DROP INDEX uk_product_variant',
  'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

ALTER TABLE products
  ADD UNIQUE KEY uk_product_variant (
    name, building_id, payment_frequency, premise_type, mbps, extra_bandwidth
  );
