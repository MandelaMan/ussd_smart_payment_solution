-- Tagged users on a note follow-up get one email the day before it is due.
-- Cleared when the due date changes so the new date gets its own reminder.
ALTER TABLE action_items
  ADD COLUMN due_reminder_emailed_at DATETIME NULL AFTER customer_completed_notified_at;
