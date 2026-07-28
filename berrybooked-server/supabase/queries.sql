-- ============================================================
-- BerryBooked — everyday queries (for the dashboard & the bot)
-- Every query here runs as-is in the Supabase SQL Editor.
-- Run ONE query at a time (highlight it, then Run).
-- "my_clinic" finds your clinic automatically; where you see
-- values like '+919812345678', edit them to what you need.
-- ============================================================

-- Your clinic id and name (run once to confirm seed worked)
select id, name from clinics;

-- ---------- Leads (replaces GET /api/leads) ----------
with my_clinic as (select id from clinics limit 1)
select phone, name, service, stage, source, created_at
from leads
where clinic_id = (select id from my_clinic)
order by created_at desc;

-- Lead pipeline counts (dashboard widget)
with my_clinic as (select id from clinics limit 1)
select stage, count(*) as leads
from leads
where clinic_id = (select id from my_clinic)
group by stage
order by array_position(array['New','Engaged','Qualified','Booked','Lost'], stage);

-- Upsert a lead when a patient messages (what upsertLead() does)
with my_clinic as (select id from clinics limit 1)
insert into leads (clinic_id, phone, name, service, stage)
select id, '+919812345678', 'Ravi Sharma', 'first consultation', 'New'
from my_clinic
on conflict (clinic_id, phone)
do update set name    = coalesce(excluded.name, leads.name),
              service = coalesce(excluded.service, leads.service),
              stage   = excluded.stage,
              updated_at = now();

-- ---------- Appointments (replaces GET /api/appointments) ----------
with my_clinic as (select id from clinics limit 1)
select phone, name, service, date, time, status
from appointments
where clinic_id = (select id from my_clinic)
order by date, time;

-- Today's schedule
with my_clinic as (select id from clinics limit 1)
select time, name, service, status
from appointments
where clinic_id = (select id from my_clinic)
  and date = current_date and status = 'confirmed'
order by time;

-- Book a slot (fails on the unique index if the slot is taken — that's
-- your double-booking guard, same as book() in booking.js)
with my_clinic as (select id from clinics limit 1)
insert into appointments (clinic_id, phone, name, service, date, time)
select id, '+919812345678', 'Ravi Sharma', 'first consultation', current_date, '5:00 PM'
from my_clinic;

-- Taken slots for a day (bot computes free slots as open hours minus these)
with my_clinic as (select id from clinics limit 1)
select time
from appointments
where clinic_id = (select id from my_clinic)
  and date = current_date and status <> 'cancelled';

-- Cancel an appointment (edit the phone/date/time to match the booking)
with my_clinic as (select id from clinics limit 1)
update appointments set status = 'cancelled'
where clinic_id = (select id from my_clinic)
  and phone = '+919812345678' and date = current_date and time = '5:00 PM';

-- ---------- Conversations (replaces GET /api/conversations) ----------
with my_clinic as (select id from clinics limit 1)
select c.phone,
       coalesce(c.patient_name, c.phone) as name,
       c.last_message_at,
       (select m.text from messages m
        where m.conversation_id = c.id
        order by m.created_at desc limit 1) as last
from conversations c
where c.clinic_id = (select id from my_clinic)
order by c.last_message_at desc nulls last;

-- Full message history for one chat
with my_clinic as (select id from clinics limit 1)
select m.sender, m.text, m.created_at
from messages m
join conversations c on c.id = m.conversation_id
where c.clinic_id = (select id from my_clinic)
  and c.phone = '+919812345678'
order by m.created_at;

-- Record an incoming/outgoing message (what addMessage() does)
-- sender must be: 'patient', 'bot', or 'staff'
with my_clinic as (select id from clinics limit 1),
convo as (
  insert into conversations (clinic_id, phone)
  select id, '+919812345678' from my_clinic
  on conflict (clinic_id, phone) do update set phone = excluded.phone
  returning id
)
insert into messages (conversation_id, sender, text)
select id, 'patient', 'Hi, do you have any slots today?' from convo;

-- ---------- Clinic & services (replaces GET /api/clinic) ----------
select c.name, c.doctor, c.address, c.hours, c.speciality,
       jsonb_object_agg(s.name, s.price) as pricing
from clinics c
left join services s on s.clinic_id = c.id
group by c.id;

-- ---------- Team ----------
-- Invite a teammate: they sign up first (login page), then run this
-- with their email:
with my_clinic as (select id from clinics limit 1)
insert into clinic_members (clinic_id, user_id, role)
select (select id from my_clinic), id, 'staff'
from auth.users
where email = 'teammate@example.com';

-- ---------- Doctor profiles (from the signup form) ----------
-- All doctors with computed age
select full_name, specialty, phone, birthday, age, clinic_name, about
from doctor_profiles_with_age;

-- Update your own profile bits later
update doctor_profiles
set about = '15 years in sports injury rehab', updated_at = now()
where user_id = (select id from auth.users where email = 'berrybooked@gmail.com');

-- ---------- Patients (notes + merged history) ----------
-- The Patients tab, straight from the database
with my_clinic as (select id from clinics limit 1)
select phone, name, stage, service, notes,
       message_count, visit_count, last_visit, last_activity
from patient_profiles
where clinic_id = (select id from my_clinic)
order by last_activity desc nulls last;

-- Save doctor's notes for a patient (what PATCH /api/patients does)
with my_clinic as (select id from clinics limit 1)
insert into patients (clinic_id, phone, name, notes)
select id, '+919812345678', 'Ravi Sharma', 'lower back pain, prefers evenings'
from my_clinic
on conflict (clinic_id, phone)
do update set notes = excluded.notes,
              name  = coalesce(excluded.name, patients.name),
              updated_at = now();

-- One patient's full visit history
with my_clinic as (select id from clinics limit 1)
select date, time, service, status
from appointments
where clinic_id = (select id from my_clinic) and phone = '+919812345678'
order by date desc, time desc;

-- ---------- Quick stats for the dashboard header ----------
with my_clinic as (select id from clinics limit 1)
select
  (select count(*) from leads
    where clinic_id = (select id from my_clinic))               as total_leads,
  (select count(*) from appointments
    where clinic_id = (select id from my_clinic)
      and date = current_date and status = 'confirmed')         as appts_today,
  (select count(*) from conversations
    where clinic_id = (select id from my_clinic)
      and last_message_at > now() - interval '24 hours')        as active_chats_24h;
