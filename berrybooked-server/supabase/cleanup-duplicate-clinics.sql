-- ============================================================
-- BerryBooked — one user = one clinic
-- Deletes duplicate clinics per owner, keeping each owner's most
-- active clinic (tie: the oldest). The duplicates were created by
-- a race in the server (now fixed) and are empty.
-- Run once in the SQL Editor.
-- ============================================================
with ranked as (
  select c.id,
         row_number() over (
           partition by c.owner_id
           order by (select count(*) from leads l where l.clinic_id = c.id)
                  + (select count(*) from appointments a where a.clinic_id = c.id)
                  + (select count(*) from conversations v where v.clinic_id = c.id) desc,
                  c.created_at asc
         ) as rn
  from clinics c
)
delete from clinics where id in (select id from ranked where rn > 1);

-- sanity check: one clinic per owner
select u.email, count(c.id) as clinics
from auth.users u left join clinics c on c.owner_id = u.id
group by u.email;
