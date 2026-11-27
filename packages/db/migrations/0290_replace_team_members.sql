-- 0290: one atomic write replaces a team's members (team Tournaments, slice 1c-2a; ADR-022).
--
-- The organiser names a team's members: a Person of the Event on a numbered Slot, or as a Reserve
-- (a row with no position), one of them the Captain (ruling 1121). A row is a named member: an
-- empty Slot has no row (0281). The API saves the whole roster at once, with the team's size.
--
-- WHY ONE FUNCTION. Row by row, two saves break the unique indexes of 0281 although the roster
-- they make is valid: a move (Anna from Slot 1 to Slot 2, Ben from Slot 2 to Slot 1) breaks
-- `team_slots_one_per_position`, and a size cut with the cut Slot emptied needs the row gone before
-- the size shrinks. One function call is one transaction: it deletes the team's live rows, sets the
-- size, then inserts the new rows.
--
-- WHAT CHANGES. `replace_team_members(p_team_id, p_size, p_members)`. `p_members` is a JSON array
-- of `{ "person_id": uuid, "position": int or null, "is_captain": bool }`. In order:
--   1. It locks the team row FOR UPDATE. Two saves of one team wait for each other; the later
--      replaces the whole roster (last writer wins, as for every team field).
--   2. It refuses, each time with SQLSTATE 23514, a message that starts with the reason and a
--      colon, and a JSON object in DETAIL that holds the names as parameters (never an English
--      sentence; the API reads `error.details` and words the refusal in EN and FR):
--        team_not_found:        the team is gone                          {"teamId"}
--        team_member_gone:      a named Person has no row                 {"personId"}
--        team_member_of_event:  a named Person is of another Event        {"personId"}
--        team_seat_above_size:  a Slot number above the size (ruling 1115) {"position", "personId", "size"}
--        team_members_cap:      the size plus the Reserves above 10       {"size", "reserves"}
--        team_member_elsewhere: a named Person holds a live row of another team of the
--                               Tournament                                {"personId", "teamId", "teamName"}
--      The checks run in that order, each over every member. The Person check runs before the
--      Event check: a deleted Person is the common case, and the API then needs no name it cannot
--      read.
--   3. It deletes the team's live rows (`retired_at is null`), sets `size` and `updated_at`, and
--      inserts the new rows ORDERED BY `person_id`.
--
-- THE RACES. Two teams of one Tournament may name the same Person at once. Each save holds its own
-- team's lock, so the "elsewhere" check passes twice; the unique index
-- `team_slots_one_team_per_person` is the judge: the second insert waits for the first save, then
-- fails 23505, which the API maps to `team_member_elsewhere`. Two saves that name the same two
-- Persons in opposite payload order insert in `person_id` order, so they meet on the first key:
-- one 23505, never a deadlock (40P01). A Person deleted between the checks and the commit fails the
-- deferred key `team_slots_person_id_fkey` at commit (23503). The argument assumes READ COMMITTED,
-- which the API and PostgREST use: each statement of the function takes a new snapshot.
--
-- WHAT DOES NOT CHANGE. No table, no column, no index, no rule. `retired_at` is never set: no
-- Exchange points at a row before slice 2.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- As 0207: SECURITY INVOKER, search_path pinned, and all three grant statements. The API calls it
-- only through the service-role client. The Supabase image grants EXECUTE to anon and
-- authenticated BY NAME on every new function, so a revoke aimed at PUBLIC leaves them able to call
-- it (0184); they are revoked by name.

create or replace function public.replace_team_members(
  p_team_id uuid,
  p_size    integer,
  p_members jsonb
)
returns void
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_tournament uuid;
  v_event      uuid;
  v_person     uuid;
  v_position   integer;
  v_reserves   integer;
  v_team       uuid;
  v_team_name  text;
begin
  select tm.tournament_id, t.event_id
    into v_tournament, v_event
    from public.teams tm
    join public.tournaments t on t.id = tm.tournament_id
   where tm.id = p_team_id
     for update of tm;
  if not found then
    raise exception using errcode = '23514',
      message = 'team_not_found: the team no longer exists',
      detail = jsonb_build_object('teamId', p_team_id)::text;
  end if;

  select m.person_id into v_person
    from jsonb_to_recordset(p_members) as m(person_id uuid)
   where not exists (select 1 from public.persons p where p.id = m.person_id)
   order by m.person_id
   limit 1;
  if found then
    raise exception using errcode = '23514',
      message = 'team_member_gone: a named Person no longer exists',
      detail = jsonb_build_object('personId', v_person)::text;
  end if;

  select m.person_id into v_person
    from jsonb_to_recordset(p_members) as m(person_id uuid)
    join public.persons p on p.id = m.person_id
   where p.event_id <> v_event
   order by m.person_id
   limit 1;
  if found then
    raise exception using errcode = '23514',
      message = 'team_member_of_event: a named Person is of another Event',
      detail = jsonb_build_object('personId', v_person)::text;
  end if;

  select m.position, m.person_id into v_position, v_person
    from jsonb_to_recordset(p_members) as m(person_id uuid, position integer)
   where m.position > p_size
   order by m.position
   limit 1;
  if found then
    raise exception using errcode = '23514',
      message = 'team_seat_above_size: a Slot number is above the size',
      detail = jsonb_build_object('position', v_position, 'personId', v_person, 'size', p_size)::text;
  end if;

  select count(*)::integer into v_reserves
    from jsonb_to_recordset(p_members) as m(position integer)
   where m.position is null;
  if p_size + v_reserves > 10 then
    raise exception using errcode = '23514',
      message = 'team_members_cap: the Slots and Reserves are more than 10',
      detail = jsonb_build_object('size', p_size, 'reserves', v_reserves)::text;
  end if;

  select s.person_id, s.team_id, tm.name into v_person, v_team, v_team_name
    from public.team_slots s
    join public.teams tm on tm.id = s.team_id
   where s.tournament_id = v_tournament
     and s.team_id <> p_team_id
     and s.retired_at is null
     and s.person_id in (select m.person_id
                           from jsonb_to_recordset(p_members) as m(person_id uuid))
   order by s.person_id
   limit 1;
  if found then
    raise exception using errcode = '23514',
      message = 'team_member_elsewhere: a named Person is on another team of the Tournament',
      detail = jsonb_build_object('personId', v_person, 'teamId', v_team,
                                  'teamName', v_team_name)::text;
  end if;

  delete from public.team_slots
   where team_id = p_team_id
     and retired_at is null;

  update public.teams
     set size = p_size,
         updated_at = now()
   where id = p_team_id;

  -- In person_id order: two saves naming the same Persons meet on the first key (THE RACES).
  insert into public.team_slots (team_id, tournament_id, position, person_id, is_captain)
  select p_team_id, v_tournament, m.position, m.person_id, coalesce(m.is_captain, false)
    from jsonb_to_recordset(p_members) as m(person_id uuid, position integer, is_captain boolean)
   order by m.person_id;
end;
$$;

comment on function public.replace_team_members(uuid, integer, jsonb) is
  'Replaces a team''s live members and its size in one call, or refuses with a named reason (0290).';

revoke all on function public.replace_team_members(uuid, integer, jsonb)
  from public;

-- Named explicitly: the image grants EXECUTE to these two by name, and a role-specific grant
-- survives a revoke aimed at PUBLIC (see 0184).
revoke execute on function public.replace_team_members(uuid, integer, jsonb)
  from anon, authenticated;

grant execute on function public.replace_team_members(uuid, integer, jsonb)
  to service_role;

-- Prove it landed, from the catalog only (it also runs on production: no row is written). The
-- function once, VOLATILE, SECURITY INVOKER, its search_path pinned, closed to the web roles and
-- open to service_role.
do $$
begin
  if not exists (select 1 from pg_proc p
                  where p.oid = 'public.replace_team_members(uuid, integer, jsonb)'::regprocedure
                    and p.provolatile = 'v'
                    and not p.prosecdef
                    and p.proconfig = array['search_path=public, pg_catalog']
                    and not has_function_privilege('anon', p.oid, 'execute')
                    and not has_function_privilege('authenticated', p.oid, 'execute')
                    and has_function_privilege('service_role', p.oid, 'execute')) then
    raise exception '0290: replace_team_members is not VOLATILE, not SECURITY INVOKER, has no pinned search_path, or is open to a web role';
  end if;
  if (select count(*) from pg_proc p
       where p.pronamespace = 'public'::regnamespace and p.proname = 'replace_team_members') <> 1 then
    raise exception '0290: replace_team_members has more than one signature';
  end if;
end
$$;

notify pgrst, 'reload schema';
