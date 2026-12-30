-- Record when a suspended customer is put back on service so disconnect
-- and reconnect times can be checked against non-payment and later payment.

ALTER TABLE customer_events
  MODIFY event_type ENUM(
    'created',
    'upgrade',
    'downgrade',
    'switch_apartment',
    'cancel',
    'type_change',
    'disconnect',
    'pause',
    'resume',
    'reassign',
    'tv_count',
    'extra_decoder_count',
    'reinstate',
    'reconnect'
  ) NOT NULL;
