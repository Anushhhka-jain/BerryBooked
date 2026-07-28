-- ============================================================
-- BerryBooked — migration 5: patient engagement
-- Run AFTER migration-4 (safe to re-run; everything idempotent).
-- Adds four competitor-parity features:
--   • Broadcasts / campaigns  → broadcasts table (send history)
--   • Recall / reactivation   → reuses broadcasts + patient data
--   • Reviews & reputation     → clinics.google_review_url +
--                                appointments.review_sent
--   • Pre-visit intake         → patients.intake (jsonb)
--   • Digital prescriptions    → prescriptions table
-- ============================================================

-- ---------- 1. Reviews: clinic review link + per-visit guard ----------
alter table clinics
  add column if not exists google_review_url text;

alter table appointments
  add column if not exists review_sent boolean not null default false;

-- ---------- 2. Pre-visit intake (attached to the patient profile) ----------
-- { reason, duration, collected_at } — collected by the bot after booking.
alter table patients
  add column if not exists intake jsonb;

-- ---------- 3. Broadcasts / campaigns (send history) ----------
create table if not exists broadcasts (
  id         uuid primary key default gen_random_uuid(),
  clinic_id  uuid not null references clinics(id) on delete cascade,
  segment    text not null,              -- 'all' | 'inactive-90d' | 'unfinished-plan' | ...
  message    text not null,
  sent       int  not null default 0,    -- recipients actually messaged
  failed     int  not null default 0,
  created_at timestamptz not null default now()
);

alter table broadcasts enable row level security;
drop policy if exists broadcasts_member on broadcasts;
create policy broadcasts_member on broadcasts for all
  using (is_clinic_member(clinic_id)) with check (is_clinic_member(clinic_id));

create index if not exists idx_broadcasts_clinic
  on broadcasts (clinic_id, created_at desc);

-- ---------- 4. Digital prescriptions (EMR-lite) ----------
create table if not exists prescriptions (
  id             uuid primary key default gen_random_uuid(),
  clinic_id      uuid not null references clinics(id) on delete cascade,
  phone          text not null,
  name           text,
  appointment_id uuid references appointments(id) on delete set null,
  diagnosis      text,
  medicines      text,              -- free text, one medicine per line
  advice         text,
  follow_up      text,
  created_at     timestamptz not null default now()
);

alter table prescriptions enable row level security;
drop policy if exists prescriptions_member on prescriptions;
create policy prescriptions_member on prescriptions for all
  using (is_clinic_member(clinic_id)) with check (is_clinic_member(clinic_id));

create index if not exists idx_prescriptions_clinic_phone
  on prescriptions (clinic_id, phone, created_at desc);
