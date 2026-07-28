-- ============================================================
-- BerryBooked — one-time user fix
-- Paste the WHOLE file into Supabase → SQL Editor → Run.
-- Does two things:
--   1. Marks every existing user as email-confirmed
--      (unblocks berrybooked@gmail.com)
--   2. Creates anushka22112005@gmail.com / bb1234, already
--      confirmed, if it doesn't exist yet
-- ============================================================

-- 1. Confirm all unconfirmed users
update auth.users
set email_confirmed_at = now()
where email_confirmed_at is null;

-- 2. Create the anushka account, pre-confirmed
insert into auth.users
  (instance_id, id, aud, role, email, encrypted_password,
   email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
   created_at, updated_at)
select
  '00000000-0000-0000-0000-000000000000',
  gen_random_uuid(),
  'authenticated',
  'authenticated',
  'anushka22112005@gmail.com',
  crypt('bb1234', gen_salt('bf')),
  now(),
  '{"provider":"email","providers":["email"]}',
  '{}',
  now(), now()
where not exists
  (select 1 from auth.users where email = 'anushka22112005@gmail.com');

-- Matching identity row (newer Supabase versions require this for login)
insert into auth.identities
  (id, user_id, provider_id, identity_data, provider,
   last_sign_in_at, created_at, updated_at)
select
  gen_random_uuid(), u.id, u.id::text,
  jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
  'email', now(), now(), now()
from auth.users u
where u.email = 'anushka22112005@gmail.com'
  and not exists
    (select 1 from auth.identities i
     where i.user_id = u.id and i.provider = 'email');

-- Sanity check: you should see both users, both confirmed
select email, email_confirmed_at is not null as confirmed, created_at
from auth.users
order by created_at;
