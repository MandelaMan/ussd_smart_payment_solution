-- Occupancy and customer history need a reinstate reason so a cancelled
-- account can be put back in service without reusing the cancel row.

ALTER TABLE apartment_history
  MODIFY reason ENUM(
    'signup',
    'switch_in',
    'switch_out',
    'cancel',
    'reinstate'
  ) NOT NULL;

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
    'reinstate'
  ) NOT NULL;
