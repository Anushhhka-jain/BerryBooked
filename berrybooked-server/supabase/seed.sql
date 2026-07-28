-- ============================================================
-- BerryBooked — seed data
-- Run AFTER schema.sql. Creates the demo clinic owned by the
-- berrybooked@gmail.com account (the user must already exist).
-- ============================================================

with owner as (
  select id from auth.users where email = 'berrybooked@gmail.com'
),
clinic as (
  insert into clinics (owner_id, name, doctor, address, hours, speciality)
  select id,
         'Kulkarni Physio Care',
         'Dr. Meera',
         'Shop 4, Sunshine Plaza, Andheri West, Mumbai',
         'Mon–Sat, 9:00 AM – 8:00 PM',
         'physiotherapy'
  from owner
  returning id
)
insert into services (clinic_id, name, price)
select clinic.id, s.name, s.price
from clinic,
     (values ('first consultation', 600),
             ('follow-up session',  500),
             ('8-session package',  3600),
             ('home visit',         900)) as s(name, price);
