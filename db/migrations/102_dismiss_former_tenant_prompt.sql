-- Hide the "previous tenant Zoho contact" warning when staff already
-- corrected the contact directly in Zoho Books.

ALTER TABLE customers
  ADD COLUMN former_tenant_prompt_dismissed_at DATETIME NULL
  AFTER zoho_billing_error;
