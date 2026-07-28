-- ============================================================
-- BerryBooked — repair SQL-created users
-- The users inserted by fix-users.sql left internal token fields
-- NULL, which makes Supabase auth throw "Database error querying
-- schema" on login. This sets them to the empty strings Supabase
-- expects. Run the whole file once in the SQL Editor.
-- ============================================================
update auth.users set
  confirmation_token         = coalesce(confirmation_token, ''),
  recovery_token             = coalesce(recovery_token, ''),
  email_change               = coalesce(email_change, ''),
  email_change_token_new     = coalesce(email_change_token_new, ''),
  email_change_token_current = coalesce(email_change_token_current, ''),
  phone_change               = coalesce(phone_change, ''),
  phone_change_token         = coalesce(phone_change_token, ''),
  reauthentication_token     = coalesce(reauthentication_token, '')
where confirmation_token is null
   or recovery_token is null
   or email_change is null
   or email_change_token_new is null
   or email_change_token_current is null
   or phone_change is null
   or phone_change_token is null
   or reauthentication_token is null;

-- sanity check — every user should now log in fine
select email, email_confirmed_at is not null as confirmed from auth.users;
