-- Daraja C2B confirmations now send a 64-character hashed MSISDN.
-- VARCHAR(32) rejected those inserts, so live paybill receipts never reached Transactions.

ALTER TABLE payment_transactions
  MODIFY phone VARCHAR(128) NULL;
