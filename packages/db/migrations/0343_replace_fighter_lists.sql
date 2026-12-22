-- 0343: a Fighter's medals, clubs and weapons are each saved in one write.
--
-- THE STORY. Léa fixes a typo in her bio and presses Save. Her profile page sends every list back, and
-- the API saved each one in two calls: it deleted the old rows, then inserted the new ones. When the
-- second call failed, her medals were gone.
--
-- WHAT CHANGES. Three functions; no table, no row. Each takes a person's old list off and puts the new
-- one in, in one transaction: a row that a constraint refuses brings the old list back. The CSV imports
-- (`weapon-import.util.ts`) saved the weapons in two calls too, and now call the same function.
--   `replace_fighter_manual_medals(p_global_person_id, p_medals)`: `[{competition, year, rank, weapon}]`
--   `replace_fighter_clubs(p_global_person_id, p_clubs)`: `[{club_id, role, sort_order}]`
--   `replace_fighter_weapons(p_global_person_id, p_weapons)`: `[{weapon_id, favorite, level, style}]`
-- A medal and a weapon take their place in the list as `sort_order`, from 0. A club sends its own: main,
-- secondary and previous clubs are counted apart.
--
-- The person comes from the PARAMETER, never from a row: the delete is for that person, so the insert
-- must be too (as 0190).
--
-- THE RACE. Two Saves of one Fighter in the same instant (two tabs, or an import beside a Save). Each
-- function locks the person's row first, so the second waits for the first to commit; its delete then
-- sees the rows the first wrote, and the last Save's list stands alone. Without the lock the delete
-- missed them: both medal lists stayed, and a club or a weapon in both was refused by its unique key.
-- A merge locks the same row (`merge_fighters`, 0212), so a Save and a merge wait for each other too.
-- `for no key update`, not `for update`: the foreign-key check of another insert that names the person
-- (a claim that seeds a main club) does not wait for a Save.
--
-- WHAT DOES NOT CHANGE. The three tables, their rules and their grants.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- As 0190: SECURITY INVOKER (the default), search_path pinned, closed to PUBLIC and to the two web
-- roles by name (0184), granted to the service role, the API's.

create or replace function public.replace_fighter_manual_medals(
  p_global_person_id uuid,
  p_medals           jsonb
)
returns void
language sql
volatile
set search_path = public, pg_catalog
as $$
  select 1 from public.global_persons where id = p_global_person_id for no key update;

  delete from public.fighter_manual_medals
   where global_person_id = p_global_person_id;

  insert into public.fighter_manual_medals (
    global_person_id, competition, year, rank, weapon, sort_order
  )
  select
    p_global_person_id,
    m.medal ->> 'competition',
    (m.medal ->> 'year')::integer,
    (m.medal ->> 'rank')::integer,
    m.medal ->> 'weapon',
    m.place - 1
  from jsonb_array_elements(coalesce(p_medals, '[]'::jsonb)) with ordinality as m(medal, place);
$$;

create or replace function public.replace_fighter_clubs(
  p_global_person_id uuid,
  p_clubs            jsonb
)
returns void
language sql
volatile
set search_path = public, pg_catalog
as $$
  select 1 from public.global_persons where id = p_global_person_id for no key update;

  delete from public.fighter_clubs
   where global_person_id = p_global_person_id;

  insert into public.fighter_clubs (
    global_person_id, club_id, role, sort_order
  )
  select
    p_global_person_id,
    (c.club ->> 'club_id')::uuid,
    c.club ->> 'role',
    (c.club ->> 'sort_order')::integer
  from jsonb_array_elements(coalesce(p_clubs, '[]'::jsonb)) as c(club);
$$;

create or replace function public.replace_fighter_weapons(
  p_global_person_id uuid,
  p_weapons          jsonb
)
returns void
language sql
volatile
set search_path = public, pg_catalog
as $$
  select 1 from public.global_persons where id = p_global_person_id for no key update;

  delete from public.fighter_weapons
   where global_person_id = p_global_person_id;

  insert into public.fighter_weapons (
    global_person_id, weapon_id, favorite, level, style, sort_order
  )
  select
    p_global_person_id,
    (w.weapon ->> 'weapon_id')::uuid,
    (w.weapon ->> 'favorite')::boolean,
    w.weapon ->> 'level',
    w.weapon ->> 'style',
    w.place - 1
  from jsonb_array_elements(coalesce(p_weapons, '[]'::jsonb)) with ordinality as w(weapon, place);
$$;

revoke all on function public.replace_fighter_manual_medals(uuid, jsonb) from public;
revoke all on function public.replace_fighter_clubs(uuid, jsonb) from public;
revoke all on function public.replace_fighter_weapons(uuid, jsonb) from public;

-- The image grants EXECUTE to these two by name, which a revoke from PUBLIC leaves (0184).
revoke execute on function public.replace_fighter_manual_medals(uuid, jsonb) from anon, authenticated;
revoke execute on function public.replace_fighter_clubs(uuid, jsonb) from anon, authenticated;
revoke execute on function public.replace_fighter_weapons(uuid, jsonb) from anon, authenticated;

grant execute on function public.replace_fighter_manual_medals(uuid, jsonb) to service_role;
grant execute on function public.replace_fighter_clubs(uuid, jsonb) to service_role;
grant execute on function public.replace_fighter_weapons(uuid, jsonb) to service_role;

notify pgrst, 'reload schema';
