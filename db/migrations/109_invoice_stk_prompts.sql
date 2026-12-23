-- Staff-initiated M-Pesa STK prompts for unpaid invoices.
-- CheckoutRequestID ties the Daraja callback back to the Zoho invoice.

CREATE TABLE IF NOT EXISTS invoice_stk_prompts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  customer_id INT UNSIGNED NULL,
  agency_id INT UNSIGNED NULL,
  zoho_invoice_id VARCHAR(64) NOT NULL,
  invoice_number VARCHAR(64) NULL,
  amount DECIMAL(12, 2) NOT NULL,
  stk_amount DECIMAL(12, 2) NOT NULL,
  phone VARCHAR(32) NOT NULL,
  account_reference VARCHAR(191) NOT NULL,
  checkout_request_id VARCHAR(128) NULL,
  merchant_request_id VARCHAR(128) NULL,
  status ENUM('pending', 'success', 'failed', 'cancelled') NOT NULL DEFAULT 'pending',
  result_desc VARCHAR(255) NULL,
  created_by INT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  completed_at TIMESTAMP NULL,
  PRIMARY KEY (id),
  KEY idx_invoice_stk_invoice (zoho_invoice_id, status),
  KEY idx_invoice_stk_checkout (checkout_request_id),
  KEY idx_invoice_stk_customer (customer_id),
  KEY idx_invoice_stk_agency (agency_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
