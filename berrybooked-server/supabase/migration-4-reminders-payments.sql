-- ============================================================
-- BerryBooked — migration 4: reminders, payments, human handoff
-- Run AFTER migration-3 (safe to re-run).
--   appointments: reminder tracking + payment status/amount
--   conversations: handoff flag (bot paused, doctor replying)
--   clinics: UPI id for payment links
-- ============================================================

alter table appointments
  add column if not exists reminder24_sent boolean not null default false,
  add column if not exists reminder1_sent  boolean not null default false,
  add column if not exists payment_status  text not null default 'na'
    check (payment_status in ('na','pending','claimed','paid')),
  add column if not exists amount numeric(10,2);

alter table conversations
  add column if not exists handoff boolean not null default false;

alter table clinics
  add column if not exists upi_id text;
