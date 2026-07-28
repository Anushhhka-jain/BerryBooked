-- ============================================================
-- BerryBooked — Supabase schema
-- Paste into: Supabase Dashboard → SQL Editor → New query → Run
-- Mirrors the local db.json model (clinics, leads, conversations,
-- messages, appointments) but multi-tenant: every row belongs to
-- a clinic, and row-level security lets users see only clinics
-- they are members of.
-- ============================================================

-- ---------- 1. Clinics (one row per clinic / tenant) ----------
create table if not exists clinics (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references auth.users(id) on delete cascade,
  name        text not null,
  doctor      text,
  address     text,
  hours       text default 'Mon–Sat, 9:00 AM – 8:00 PM',
  speciality  text default 'physiotherapy',
  open_hour   int  not null default 9,   -- booking window, 24h clock
  close_hour  int  not null default 20,
  whatsapp_phone_number_id text,          -- Meta Cloud API id (later)
  created_at  timestamptz not null default now()
);

-- ---------- 2. Clinic members (multiple users per clinic) ----------
create table if not exists clinic_members (
  clinic_id  uuid not null references clinics(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  role       text not null default 'staff' check (role in ('owner','staff')),
  created_at timestamptz not null default now(),
  primary key (clinic_id, user_id)
);

-- Auto-add the creator as an owner-member of their clinic.
create or replace function add_owner_as_member()
returns trigger language plpgsql security definer as $$
begin
  insert into clinic_members (clinic_id, user_id, role)
  values (new.id, new.owner_id, 'owner')
  on conflict do nothing;
  return new;
end $$;

drop trigger if exists trg_clinic_owner_member on clinics;
create trigger trg_clinic_owner_member
  after insert on clinics
  for each row execute function add_owner_as_member();

-- ---------- 3. Services & pricing ----------
create table if not exists services (
  id         uuid primary key default gen_random_uuid(),
  clinic_id  uuid not null references clinics(id) on delete cascade,
  name       text not null,
  price      numeric(10,2) not null,
  created_at timestamptz not null default now(),
  unique (clinic_id, name)
);

-- ---------- 4. Leads ----------
create table if not exists leads (
  id         uuid primary key default gen_random_uuid(),
  clinic_id  uuid not null references clinics(id) on delete cascade,
  phone      text not null,
  name       text,
  service    text,
  stage      text not null default 'New'
             check (stage in ('New','Engaged','Qualified','Booked','Lost')),
  source     text not null default 'WhatsApp',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (clinic_id, phone)
);

-- ---------- 5. Conversations & messages ----------
create table if not exists conversations (
  id              uuid primary key default gen_random_uuid(),
  clinic_id       uuid not null references clinics(id) on delete cascade,
  phone           text not null,
  patient_name    text,
  last_message_at timestamptz,
  created_at      timestamptz not null default now(),
  unique (clinic_id, phone)
);

create table if not exists messages (
  id              bigint generated always as identity primary key,
  conversation_id uuid not null references conversations(id) on delete cascade,
  sender          text not null check (sender in ('patient','bot','staff')),
  text            text not null,
  created_at      timestamptz not null default now()
);

-- Keep conversations.last_message_at fresh automatically.
create or replace function touch_conversation()
returns trigger language plpgsql as $$
begin
  update conversations set last_message_at = new.created_at
  where id = new.conversation_id;
  return new;
end $$;

drop trigger if exists trg_touch_conversation on messages;
create trigger trg_touch_conversation
  after insert on messages
  for each row execute function touch_conversation();

-- ---------- 6. Appointments ----------
create table if not exists appointments (
  id         uuid primary key default gen_random_uuid(),
  clinic_id  uuid not null references clinics(id) on delete cascade,
  phone      text not null,
  name       text,
  service    text,
  date       date not null,
  time       text not null,              -- e.g. '5:00 PM' (matches booking.js)
  status     text not null default 'confirmed'
             check (status in ('confirmed','completed','cancelled','no-show')),
  created_at timestamptz not null default now()
);

-- No double-booking: one active appointment per clinic+date+time.
create unique index if not exists uq_active_slot
  on appointments (clinic_id, date, time)
  where status <> 'cancelled';

-- ---------- 7. Indexes for the dashboard queries ----------
create index if not exists idx_leads_clinic_stage   on leads (clinic_id, stage);
create index if not exists idx_appts_clinic_date    on appointments (clinic_id, date);
create index if not exists idx_convos_clinic_recent on conversations (clinic_id, last_message_at desc);
create index if not exists idx_messages_convo       on messages (conversation_id, created_at);

-- ---------- 8. Row-level security ----------
-- Browser clients (publishable key) only see clinics they belong to.
-- Your server, using the secret key, bypasses RLS — which is what the
-- WhatsApp bot needs, since patients aren't logged-in users.

create or replace function is_clinic_member(cid uuid)
returns boolean language sql stable security definer as $$
  select exists (
    select 1 from clinic_members
    where clinic_id = cid and user_id = auth.uid()
  );
$$;

alter table clinics        enable row level security;
alter table clinic_members enable row level security;
alter table services       enable row level security;
alter table leads          enable row level security;
alter table conversations  enable row level security;
alter table messages       enable row level security;
alter table appointments   enable row level security;

-- clinics: members read; owners update; any signed-in user can create one
drop policy if exists clinics_select on clinics;
create policy clinics_select on clinics for select
  using (is_clinic_member(id));
drop policy if exists clinics_insert on clinics;
create policy clinics_insert on clinics for insert
  with check (owner_id = auth.uid());
drop policy if exists clinics_update on clinics;
create policy clinics_update on clinics for update
  using (owner_id = auth.uid());

-- clinic_members: members can see the member list; owners manage it
drop policy if exists members_select on clinic_members;
create policy members_select on clinic_members for select
  using (is_clinic_member(clinic_id));
drop policy if exists members_manage on clinic_members;
create policy members_manage on clinic_members for all
  using (exists (select 1 from clinics c where c.id = clinic_id and c.owner_id = auth.uid()));

-- everything else: full access for clinic members
drop policy if exists services_member on services;
create policy services_member on services for all
  using (is_clinic_member(clinic_id)) with check (is_clinic_member(clinic_id));

drop policy if exists leads_member on leads;
create policy leads_member on leads for all
  using (is_clinic_member(clinic_id)) with check (is_clinic_member(clinic_id));

drop policy if exists convos_member on conversations;
create policy convos_member on conversations for all
  using (is_clinic_member(clinic_id)) with check (is_clinic_member(clinic_id));

drop policy if exists messages_member on messages;
create policy messages_member on messages for all
  using (exists (select 1 from conversations c
                 where c.id = conversation_id and is_clinic_member(c.clinic_id)))
  with check (exists (select 1 from conversations c
                      where c.id = conversation_id and is_clinic_member(c.clinic_id)));

drop policy if exists appts_member on appointments;
create policy appts_member on appointments for all
  using (is_clinic_member(clinic_id)) with check (is_clinic_member(clinic_id));
