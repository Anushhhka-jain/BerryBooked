-- ============================================================
-- BerryBooked — migration 3: treatment plans + per-clinic WhatsApp
-- Run AFTER migration-2 (safe to re-run).
--   1. patients.plan — the doctor's treatment plan per patient
--      { service, per_week, weeks, preferred_time, start_date }
--   2. clinics.whatsapp_* — each clinic connects its own WhatsApp
--      Cloud API number (token + phone number id)
-- ============================================================

alter table patients
  add column if not exists plan jsonb;

alter table clinics
  add column if not exists whatsapp_number text,
  add column if not exists whatsapp_token  text;
-- clinics.whatsapp_phone_number_id already exists (schema.sql)
