-- Tracks Zoho invoices that already have the public M-Pesa pay URL in terms.

CREATE TABLE IF NOT EXISTS invoice_stk_pay_links (
  zoho_invoice_id VARCHAR(64) NOT NULL,
  pay_url VARCHAR(512) NOT NULL,
  stamped_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (zoho_invoice_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
