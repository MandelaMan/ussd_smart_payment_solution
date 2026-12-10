-- Reminder type for collecting ONU / decoders one month after cancellation.

INSERT INTO action_types (type_key, name, description, requires_customer, notify_customer, sort_order)
SELECT
  'post_cancel_pickup',
  'Collect equipment after cancel',
  'One month after cancellation, collect the ONU and any decoders left in the unit if the new tenant did not take the service.',
  1,
  0,
  75
WHERE NOT EXISTS (SELECT 1 FROM action_types WHERE type_key = 'post_cancel_pickup');

INSERT INTO action_type_steps (action_type_id, step_key, label, description, sort_order)
SELECT id, 'collect_onu', 'Collect ONU', 'Retrieve the ONU left in the unit after cancellation.', 10
FROM action_types t
WHERE t.type_key = 'post_cancel_pickup'
  AND NOT EXISTS (
    SELECT 1 FROM action_type_steps s
    WHERE s.action_type_id = t.id AND s.step_key = 'collect_onu'
  );

INSERT INTO action_type_steps (action_type_id, step_key, label, description, sort_order)
SELECT id, 'collect_dstv', 'Collect DSTV decoder', 'Retrieve the DSTV decoder if this package uses one.', 20
FROM action_types t
WHERE t.type_key = 'post_cancel_pickup'
  AND NOT EXISTS (
    SELECT 1 FROM action_type_steps s
    WHERE s.action_type_id = t.id AND s.step_key = 'collect_dstv'
  );

INSERT INTO action_type_steps (action_type_id, step_key, label, description, sort_order)
SELECT id, 'restock', 'Inspect and restock', 'Check the gear and return it to stock.', 30
FROM action_types t
WHERE t.type_key = 'post_cancel_pickup'
  AND NOT EXISTS (
    SELECT 1 FROM action_type_steps s
    WHERE s.action_type_id = t.id AND s.step_key = 'restock'
  );
