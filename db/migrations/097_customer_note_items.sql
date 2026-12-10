-- One row per staff note, so a note can be actioned or resolved on its own
-- and linked to the reminder raised for the issue it describes.

CREATE TABLE IF NOT EXISTS customer_note_items (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  customer_id INT UNSIGNED NOT NULL,
  body TEXT NOT NULL,
  status ENUM('open', 'actioned', 'resolved') NOT NULL DEFAULT 'open',
  action_item_id BIGINT UNSIGNED NULL,
  created_by BIGINT UNSIGNED NULL,
  actioned_at DATETIME NULL,
  actioned_by BIGINT UNSIGNED NULL,
  resolved_at DATETIME NULL,
  resolved_by BIGINT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_customer_note_items_customer (customer_id, id),
  KEY idx_customer_note_items_status (status, created_at),
  KEY idx_customer_note_items_action (action_item_id),
  CONSTRAINT fk_customer_note_items_customer
    FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE,
  CONSTRAINT fk_customer_note_items_action
    FOREIGN KEY (action_item_id) REFERENCES action_items(id) ON DELETE SET NULL,
  CONSTRAINT fk_customer_note_items_created_by
    FOREIGN KEY (created_by) REFERENCES admin_users(id) ON DELETE SET NULL,
  CONSTRAINT fk_customer_note_items_actioned_by
    FOREIGN KEY (actioned_by) REFERENCES admin_users(id) ON DELETE SET NULL,
  CONSTRAINT fk_customer_note_items_resolved_by
    FOREIGN KEY (resolved_by) REFERENCES admin_users(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Split existing staff_notes blobs on the "---" separator the app already uses.
INSERT INTO customer_note_items (customer_id, body, status, created_at)
WITH RECURSIVE split_notes AS (
  SELECT
    c.id AS customer_id,
    TRIM(c.staff_notes) AS remaining,
    COALESCE(c.staff_notes_updated_at, c.updated_at, CURRENT_TIMESTAMP) AS noted_at,
    0 AS depth
  FROM customers c
  WHERE c.staff_notes IS NOT NULL
    AND CHAR_LENGTH(TRIM(c.staff_notes)) > 0
    AND NOT EXISTS (
      SELECT 1 FROM customer_note_items existing WHERE existing.customer_id = c.id
    )
  UNION ALL
  SELECT
    customer_id,
    TRIM(SUBSTRING(
      remaining,
      LOCATE(CONCAT(CHAR(10), '---', CHAR(10)), remaining) + 5
    )),
    noted_at,
    depth + 1
  FROM split_notes
  WHERE LOCATE(CONCAT(CHAR(10), '---', CHAR(10)), remaining) > 0
    AND depth < 40
)
SELECT
  customer_id,
  TRIM(
    CASE
      WHEN LOCATE(CONCAT(CHAR(10), '---', CHAR(10)), remaining) > 0
        THEN SUBSTRING(remaining, 1, LOCATE(CONCAT(CHAR(10), '---', CHAR(10)), remaining) - 1)
      ELSE remaining
    END
  ) AS body,
  'open',
  noted_at
FROM split_notes
WHERE CHAR_LENGTH(TRIM(
  CASE
    WHEN LOCATE(CONCAT(CHAR(10), '---', CHAR(10)), remaining) > 0
      THEN SUBSTRING(remaining, 1, LOCATE(CONCAT(CHAR(10), '---', CHAR(10)), remaining) - 1)
    ELSE remaining
  END
)) > 0;

-- Point the newest note at the customer's open note follow-up, if there is one.
UPDATE customer_note_items n
INNER JOIN (
  SELECT customer_id, MAX(id) AS note_id
  FROM customer_note_items
  GROUP BY customer_id
) latest ON latest.note_id = n.id
INNER JOIN (
  SELECT ai.customer_id, MAX(ai.id) AS action_id
  FROM action_items ai
  INNER JOIN action_types t ON t.id = ai.action_type_id AND t.type_key = 'note_followup'
  WHERE ai.status IN ('open', 'in_progress')
  GROUP BY ai.customer_id
) followup ON followup.customer_id = n.customer_id
SET n.action_item_id = followup.action_id
WHERE n.action_item_id IS NULL;
