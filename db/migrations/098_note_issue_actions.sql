-- Actions that match the notes staff actually write: due dates, payments,
-- missing billing, packages, coming back from a pause, and cancellations.
-- Customers are not emailed for these unless someone ticks that on the note.

INSERT INTO action_types (type_key, name, description, requires_customer, notify_customer, sort_order)
SELECT 'confirm_due_date', 'Fix or confirm due date',
  'The note says the due date is missing or wrong. Check the last payment and correct it.',
  1, 0, 81
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM action_types WHERE type_key = 'confirm_due_date');

INSERT INTO action_types (type_key, name, description, requires_customer, notify_customer, sort_order)
SELECT 'confirm_payment', 'Confirm payment and invoices',
  'Confirm when the customer paid, match the invoice, and set the due date from that payment.',
  1, 0, 82
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM action_types WHERE type_key = 'confirm_payment');

INSERT INTO action_types (type_key, name, description, requires_customer, notify_customer, sort_order)
SELECT 'missing_billing', 'No payments or invoices',
  'The account has no payment or invoice. Find the gap and record or raise what is missing.',
  1, 0, 83
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM action_types WHERE type_key = 'missing_billing');

INSERT INTO action_types (type_key, name, description, requires_customer, notify_customer, sort_order)
SELECT 'confirm_package', 'Confirm the right package',
  'Check the package on the account against what the customer pays, and correct it if needed.',
  1, 0, 84
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM action_types WHERE type_key = 'confirm_package');

INSERT INTO action_types (type_key, name, description, requires_customer, notify_customer, sort_order)
SELECT 'confirm_return', 'Confirm if the customer is back',
  'The note is about a pause. Confirm the dates and whether service should resume.',
  1, 0, 85
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM action_types WHERE type_key = 'confirm_return');

INSERT INTO action_types (type_key, name, description, requires_customer, notify_customer, sort_order)
SELECT 'cancel_customer', 'Cancel the customer',
  'Cancel on the date in the note, settle the balance, and release the unit.',
  1, 0, 86
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM action_types WHERE type_key = 'cancel_customer');

INSERT INTO action_type_steps (action_type_id, step_key, label, description, sort_order)
SELECT id, 'check_last_payment', 'Check the last payment', 'Find the latest payment date and amount.', 10
FROM action_types WHERE type_key = 'confirm_due_date'
AND NOT EXISTS (
  SELECT 1 FROM action_type_steps s
  JOIN action_types t ON t.id = s.action_type_id
  WHERE t.type_key = 'confirm_due_date' AND s.step_key = 'check_last_payment'
);
INSERT INTO action_type_steps (action_type_id, step_key, label, description, sort_order)
SELECT id, 'work_out_due_date', 'Work out the due date', 'The due date should cover the period that payment paid for.', 20
FROM action_types WHERE type_key = 'confirm_due_date'
AND NOT EXISTS (
  SELECT 1 FROM action_type_steps s
  JOIN action_types t ON t.id = s.action_type_id
  WHERE t.type_key = 'confirm_due_date' AND s.step_key = 'work_out_due_date'
);
INSERT INTO action_type_steps (action_type_id, step_key, label, description, sort_order)
SELECT id, 'update_due_date', 'Update the due date', 'Correct it if it does not match. Leave it if the note was already checked.', 30
FROM action_types WHERE type_key = 'confirm_due_date'
AND NOT EXISTS (
  SELECT 1 FROM action_type_steps s
  JOIN action_types t ON t.id = s.action_type_id
  WHERE t.type_key = 'confirm_due_date' AND s.step_key = 'update_due_date'
);

INSERT INTO action_type_steps (action_type_id, step_key, label, description, sort_order)
SELECT id, 'find_payment', 'Find the payment', 'Look up M-Pesa, bank, or Paystack for the date in the note.', 10
FROM action_types WHERE type_key = 'confirm_payment'
AND NOT EXISTS (
  SELECT 1 FROM action_type_steps s JOIN action_types t ON t.id = s.action_type_id
  WHERE t.type_key = 'confirm_payment' AND s.step_key = 'find_payment'
);
INSERT INTO action_type_steps (action_type_id, step_key, label, description, sort_order)
SELECT id, 'match_invoice', 'Match the invoice', 'Tie the payment to the invoice, or note that the invoice is missing.', 20
FROM action_types WHERE type_key = 'confirm_payment'
AND NOT EXISTS (
  SELECT 1 FROM action_type_steps s JOIN action_types t ON t.id = s.action_type_id
  WHERE t.type_key = 'confirm_payment' AND s.step_key = 'match_invoice'
);
INSERT INTO action_type_steps (action_type_id, step_key, label, description, sort_order)
SELECT id, 'set_due_date', 'Set the due date from that payment', 'Extend or correct the due date so it follows the payment.', 30
FROM action_types WHERE type_key = 'confirm_payment'
AND NOT EXISTS (
  SELECT 1 FROM action_type_steps s JOIN action_types t ON t.id = s.action_type_id
  WHERE t.type_key = 'confirm_payment' AND s.step_key = 'set_due_date'
);

INSERT INTO action_type_steps (action_type_id, step_key, label, description, sort_order)
SELECT id, 'search_books', 'Search Zoho and payments', 'Confirm there really is no invoice and no payment on this account.', 10
FROM action_types WHERE type_key = 'missing_billing'
AND NOT EXISTS (
  SELECT 1 FROM action_type_steps s JOIN action_types t ON t.id = s.action_type_id
  WHERE t.type_key = 'missing_billing' AND s.step_key = 'search_books'
);
INSERT INTO action_type_steps (action_type_id, step_key, label, description, sort_order)
SELECT id, 'confirm_gap', 'Confirm the gap', 'Decide whether a payment was never recorded, or billing never started.', 20
FROM action_types WHERE type_key = 'missing_billing'
AND NOT EXISTS (
  SELECT 1 FROM action_type_steps s JOIN action_types t ON t.id = s.action_type_id
  WHERE t.type_key = 'missing_billing' AND s.step_key = 'confirm_gap'
);
INSERT INTO action_type_steps (action_type_id, step_key, label, description, sort_order)
SELECT id, 'record_or_raise', 'Record the payment or raise the invoice', 'Fix the missing record. Do not email the customer unless asked.', 30
FROM action_types WHERE type_key = 'missing_billing'
AND NOT EXISTS (
  SELECT 1 FROM action_type_steps s JOIN action_types t ON t.id = s.action_type_id
  WHERE t.type_key = 'missing_billing' AND s.step_key = 'record_or_raise'
);

INSERT INTO action_type_steps (action_type_id, step_key, label, description, sort_order)
SELECT id, 'check_package', 'Check the package on the account', 'See which plan the customer is on now.', 10
FROM action_types WHERE type_key = 'confirm_package'
AND NOT EXISTS (
  SELECT 1 FROM action_type_steps s JOIN action_types t ON t.id = s.action_type_id
  WHERE t.type_key = 'confirm_package' AND s.step_key = 'check_package'
);
INSERT INTO action_type_steps (action_type_id, step_key, label, description, sort_order)
SELECT id, 'compare_payment', 'Compare it with what they pay', 'The amount they pay should match that package.', 20
FROM action_types WHERE type_key = 'confirm_package'
AND NOT EXISTS (
  SELECT 1 FROM action_type_steps s JOIN action_types t ON t.id = s.action_type_id
  WHERE t.type_key = 'confirm_package' AND s.step_key = 'compare_payment'
);
INSERT INTO action_type_steps (action_type_id, step_key, label, description, sort_order)
SELECT id, 'correct_package', 'Correct the package if it is wrong', 'Change it only when the account and the payment disagree.', 30
FROM action_types WHERE type_key = 'confirm_package'
AND NOT EXISTS (
  SELECT 1 FROM action_type_steps s JOIN action_types t ON t.id = s.action_type_id
  WHERE t.type_key = 'confirm_package' AND s.step_key = 'correct_package'
);

INSERT INTO action_type_steps (action_type_id, step_key, label, description, sort_order)
SELECT id, 'confirm_pause', 'Confirm the pause in the note', 'Check the start, length, and whether it was applied.', 10
FROM action_types WHERE type_key = 'confirm_return'
AND NOT EXISTS (
  SELECT 1 FROM action_type_steps s JOIN action_types t ON t.id = s.action_type_id
  WHERE t.type_key = 'confirm_return' AND s.step_key = 'confirm_pause'
);
INSERT INTO action_type_steps (action_type_id, step_key, label, description, sort_order)
SELECT id, 'check_if_back', 'Check if the customer is back', 'Use the note and the dates. Do not guess.', 20
FROM action_types WHERE type_key = 'confirm_return'
AND NOT EXISTS (
  SELECT 1 FROM action_type_steps s JOIN action_types t ON t.id = s.action_type_id
  WHERE t.type_key = 'confirm_return' AND s.step_key = 'check_if_back'
);
INSERT INTO action_type_steps (action_type_id, step_key, label, description, sort_order)
SELECT id, 'resume_or_hold', 'Resume service, or leave the pause', 'Turn service back on if they are back. Otherwise leave the pause as it is.', 30
FROM action_types WHERE type_key = 'confirm_return'
AND NOT EXISTS (
  SELECT 1 FROM action_type_steps s JOIN action_types t ON t.id = s.action_type_id
  WHERE t.type_key = 'confirm_return' AND s.step_key = 'resume_or_hold'
);

INSERT INTO action_type_steps (action_type_id, step_key, label, description, sort_order)
SELECT id, 'confirm_cancel_date', 'Confirm the cancellation date', 'Use the date written in the note.', 10
FROM action_types WHERE type_key = 'cancel_customer'
AND NOT EXISTS (
  SELECT 1 FROM action_type_steps s JOIN action_types t ON t.id = s.action_type_id
  WHERE t.type_key = 'cancel_customer' AND s.step_key = 'confirm_cancel_date'
);
INSERT INTO action_type_steps (action_type_id, step_key, label, description, sort_order)
SELECT id, 'settle_and_collect', 'Settle the balance and collect equipment', 'Clear what is owed and pick up gear that is still out.', 20
FROM action_types WHERE type_key = 'cancel_customer'
AND NOT EXISTS (
  SELECT 1 FROM action_type_steps s JOIN action_types t ON t.id = s.action_type_id
  WHERE t.type_key = 'cancel_customer' AND s.step_key = 'settle_and_collect'
);
INSERT INTO action_type_steps (action_type_id, step_key, label, description, sort_order)
SELECT id, 'cancel_and_release', 'Cancel and release the unit', 'Cancel the subscription and free the apartment or shop.', 30
FROM action_types WHERE type_key = 'cancel_customer'
AND NOT EXISTS (
  SELECT 1 FROM action_type_steps s JOIN action_types t ON t.id = s.action_type_id
  WHERE t.type_key = 'cancel_customer' AND s.step_key = 'cancel_and_release'
);
