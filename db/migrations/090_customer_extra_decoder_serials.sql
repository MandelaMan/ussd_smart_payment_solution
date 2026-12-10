-- Extra DSTV decoders each have their own IUC/serial.
-- The included decoder stays in dstv_decoder_serial.
ALTER TABLE customers
  ADD COLUMN dstv_extra_decoder_serials JSON NULL AFTER dstv_decoder_serial;
