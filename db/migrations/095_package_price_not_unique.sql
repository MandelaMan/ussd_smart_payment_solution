-- Package identity is the catalog variant (category + plan + billing period)
-- for a building and premise, not the amount charged.
-- Premium · Internet Only and Premium · Internet + DSTV + Apartonet may
-- both be priced at the same amount (for example KES 9,900) in one building.

SET @uk_price := (
  SELECT COUNT(*) FROM information_schema.statistics
  WHERE table_schema = DATABASE()
    AND table_name = 'products'
    AND index_name = 'uk_products_building_price'
);
SET @sql := IF(
  @uk_price > 0,
  'ALTER TABLE products DROP INDEX uk_products_building_price',
  'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
