-- ============================================================
-- BerryBooked — migration 2: doctor profiles + patients
-- Run AFTER schema.sql (safe to re-run; everything is idempotent).
-- Brings the database in line with the app:
--   1. doctor_profiles  — the signup form fields (name, specialty,
--      birthday, about…), auto-synced from Supabase auth signups
--   2. auto-create a clinic when a doctor signs up with a clinic name
--   3. patients         — doctor's notes per patient
--   4. patient_profiles — merged view: lead + chats + visit history
-- ============================================================

-- ---------- 1. Doctor profiles (from the signup form) ----------
create table if not exists doctor_profiles (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  full_name   text,
  specialty   text,
  phone       text,
  birthday    date,
  about       text,
  clinic_name text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table doctor_profiles enable row level security;
drop policy if exists own_profile on doctor_profiles;
create policy own_profile on doctor_profiles for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Age is computed, not stored — so it never goes stale.
create or replace view doctor_profiles_with_age
  with (security_invoker = on) as
select d.*, date_part('year', age(d.birthday))::int as age
from doctor_profiles d;

-- ---------- 2. Sync signups → profile (+ auto-create clinic) ----------
-- signup.html saves the form into user_metadata; this trigger copies
-- it into doctor_profiles and creates the doctor's clinic if named.
create or replace function sync_doctor_profile()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into doctor_profiles
    (user_id, full_name, specialty, phone, birthday, about, clinic_name)
  values (
    new.id,
    new.raw_user_meta_data->>'full_name',
    new.raw_user_meta_data->>'specialty',
    new.raw_user_meta_data->>'phone',
    nullif(new.raw_user_meta_data->>'birthday', '')::date,
    new.raw_user_meta_data->>'about',
    new.raw_user_meta_data->>'clinic_name'
  )
  on conflict (user_id) do update set
    full_name   = coalesce(excluded.full_name,   doctor_profiles.full_name),
    specialty   = coalesce(excluded.specialty,   doctor_profiles.specialty),
    phone       = coalesce(excluded.phone,       doctor_profiles.phone),
    birthday    = coalesce(excluded.birthday,    doctor_profiles.birthday),
    about       = coalesce(excluded.about,       doctor_profiles.about),
    clinic_name = coalesce(excluded.clinic_name, doctor_profiles.clinic_name),
    updated_at  = now();

  if coalesce(new.raw_user_meta_data->>'clinic_name', '') <> ''
     and not exists (select 1 from clinics where owner_id = new.id) then
    insert into clinics (owner_id, name, doctor, speciality)
    values (new.id,
            new.raw_user_meta_data->>'clinic_name',
            new.raw_user_meta_data->>'full_name',
            new.raw_user_meta_data->>'specialty');
  end if;
  return new;
end $$;

drop trigger if exists trg_sync_doctor_profile on auth.users;
create trigger trg_sync_doctor_profile
  after insert or update of raw_user_meta_data on auth.users
  for each row execute function sync_doctor_profile();

-- Backfill profiles for users who signed up before this migration.
insert into doctor_profiles
  (user_id, full_name, specialty, phone, birthday, about, clinic_name)
select id,
       raw_user_meta_data->>'full_name',
       raw_user_meta_data->>'specialty',
       raw_user_meta_data->>'phone',
       nullif(raw_user_meta_data->>'birthday', '')::date,
       raw_user_meta_data->>'about',
       raw_user_meta_data->>'clinic_name'
from auth.users
on conflict (user_id) do nothing;

-- ---------- 3. Patients (doctor's notes, corrected names) ----------
create table if not exists patients (
  id         uuid primary key default gen_random_uuid(),
  clinic_id  uuid not null references clinics(id) on delete cascade,
  phone      text not null,
  name       text,
  notes      text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (clinic_id, phone)
);

alter table patients enable row level security;
drop policy if exists patients_member on patients;
create policy patients_member on patients for all
  using (is_clinic_member(clinic_id)) with check (is_clinic_member(clinic_id));

create index if not exists idx_patients_clinic on patients (clinic_id, phone);

-- ---------- 4. Merged patient profile (the Patients tab) ----------
-- One row per phone number per clinic, combining lead info, chat
-- activity, notes, and visit counts — same shape the dashboard shows.
create or replace view patient_profiles
  with (security_invoker = on) as
with phones as (
  select clinic_id, phone from leads
  union
  select clinic_id, phone from conversations
  union
  select clinic_id, phone from appointments
  union
  select clinic_id, phone from patients
)
select
  ph.clinic_id,
  ph.phone,
  coalesce(pt.name, l.name, c.patient_name)                       as name,
  coalesce(l.stage, 'New')                                        as stage,
  l.service,
  coalesce(pt.notes, '')                                          as notes,
  least(l.created_at, c.created_at)                               as first_contact,
  greatest(c.last_message_at, l.updated_at)                       as last_activity,
  (select count(*) from messages m
    where m.conversation_id = c.id)                               as message_count,
  (select count(*) from appointments a
    where a.clinic_id = ph.clinic_id and a.phone = ph.phone
      and a.status <> 'cancelled')                                as visit_count,
  (select max(a.date) from appointments a
    where a.clinic_id = ph.clinic_id and a.phone = ph.phone
      and a.status = 'completed')                                 as last_visit
from phones ph
left join patients      pt on pt.clinic_id = ph.clinic_id and pt.phone = ph.phone
left join leads         l  on l.clinic_id  = ph.clinic_id and l.phone  = ph.phone
left join conversations c  on c.clinic_id  = ph.clinic_id and c.phone  = ph.phone;
