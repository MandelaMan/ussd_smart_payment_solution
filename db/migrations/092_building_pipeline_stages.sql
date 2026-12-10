-- Align an already-applied building pipeline with the board stages
-- (New → Active Client) and optional priority / score.

SET @db := DATABASE();

SET @has_old := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = @db
    AND TABLE_NAME = 'building_leads'
    AND COLUMN_NAME = 'stage'
    AND COLUMN_TYPE LIKE '%identified%'
);

SET @sql := IF(
  @has_old = 0,
  'SELECT 1',
  'ALTER TABLE building_leads MODIFY COLUMN stage ENUM(
      ''identified'',''contacted'',''qualified'',''proposal'',''agreement'',''onboarding'',''live'',''lost'',
      ''new'',''needs_assessment'',''proposal_sent'',''negotiation'',''won'',''installing'',''active_client''
    ) NOT NULL DEFAULT ''new'''
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @sql := IF(@has_old = 0, 'SELECT 1', 'UPDATE building_leads SET stage = ''new'' WHERE stage = ''identified''');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @sql := IF(@has_old = 0, 'SELECT 1', 'UPDATE building_leads SET stage = ''proposal_sent'' WHERE stage = ''proposal''');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @sql := IF(@has_old = 0, 'SELECT 1', 'UPDATE building_leads SET stage = ''negotiation'' WHERE stage = ''agreement''');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @sql := IF(@has_old = 0, 'SELECT 1', 'UPDATE building_leads SET stage = ''installing'' WHERE stage = ''onboarding''');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;
SET @sql := IF(@has_old = 0, 'SELECT 1', 'UPDATE building_leads SET stage = ''active_client'' WHERE stage = ''live''');
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @sql := IF(
  @has_old = 0,
  'SELECT 1',
  'ALTER TABLE building_leads MODIFY COLUMN stage ENUM(
      ''new'',''contacted'',''qualified'',''needs_assessment'',''proposal_sent'',
      ''negotiation'',''won'',''installing'',''active_client'',''lost''
    ) NOT NULL DEFAULT ''new'''
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @priority_nullable := (
  SELECT IS_NULLABLE FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'building_leads' AND COLUMN_NAME = 'priority'
);
SET @sql := IF(
  @priority_nullable = 'YES' OR @priority_nullable IS NULL,
  'SELECT 1',
  'ALTER TABLE building_leads MODIFY COLUMN priority ENUM(''low'',''normal'',''high'') NULL'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @has_score := (
  SELECT COUNT(*) FROM information_schema.COLUMNS
  WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'building_leads' AND COLUMN_NAME = 'score'
);
SET @sql := IF(
  @has_score = 0 AND (SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = @db AND TABLE_NAME = 'building_leads') > 0,
  'ALTER TABLE building_leads ADD COLUMN score TINYINT UNSIGNED NULL AFTER priority',
  'SELECT 1'
);
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;
