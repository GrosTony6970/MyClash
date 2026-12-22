-- 0342: a roster save says what it read, and a stale one is refused (slice S9 of the MCP server's Event
-- setup; ruling 1080, the plan's Task 1a).
--
-- Marc opens Lyon A at 9:58. At 10:00 Ann adds Paul as a Reserve. At 10:01 Marc makes Anna the Captain
-- and saves. The roster write replaces the whole roster, so Marc's save wrote the roster of 9:58, and
-- Paul was gone with no word. Now the save also sends the roster and the size Marc's screen loaded. They
-- are not the ones of 10:01, so the write refuses, and his screen shows Lyon A as it is now.
--
-- WHAT CHANGES.
--   1. A small read, `team_roster_is(p_team_id, p_size, p_members)`: whether the team's size and its
--      live members are exactly these.
--   2. The roster write is dropped and made again with one more parameter, `p_expected`, null by
--      default: `{ size, members: [{ person_id, position, is_captain }] }`, the roster the caller read.
--      A caller that sends five parameters (`draw_teams`, 0326) still runs and compares nothing. The old
--      signature goes: PostgREST would find two functions of one name.
--
-- THE COMPARE.
--   As a SET: the order on the wire is by Slot, then by name, and says nothing. Each member is her
--   Person, her Slot number (null: a Reserve) and the Captain mark. A live row with no Person is left out:
--   `team_slots_seat_or_reserve` (0281) allows one, and no reader shows it (`rosterOf`).
--   A `p_expected` with no `size` or no `members`, or whose `members` is null or no list, is no roster:
--   it equals none, a team with no member included, and nothing raises. Only a null `p_expected` asks
--   nothing.
--   NOT `teams.updated_at`: a logo sent from the open screen, a new name or a colour moves it, and a
--   Person's force delete does not.
--   A live roster equal to the one SENT passes too: it is the same save sent again, after its answer was
--   lost. It writes what is there already.
--   Refused with `team_changed`, SQLSTATE 23514, before every other check but the lock: a stale roster is
--   not judged.
--
-- THE RACES.
--   Two saves from one read: 0298's lock on the team row orders them. The first writes; the second then
--   compares, in a new statement, so under READ COMMITTED it reads what the first committed, and is
--   refused. Two saves that send the same roster: both pass.
--   A save and a Person's force delete: the release locks her teams first (0304), so the save compares
--   after it and is refused.
--
-- WHAT DOES NOT CHANGE. The write's body is 0304's but for the compare. No table, column, rule or grant
-- of a table changes. No row is written by this migration. The score: no ruleset reads a team.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- Two functions, as 0304's: SECURITY INVOKER, search_path pinned, EXECUTE revoked from PUBLIC and, by
-- name, from anon and authenticated (the image grants new functions to them by name, 0184), granted to
-- service_role: the write runs the read as its own caller. The DO block below proves the posture from the
-- catalog.

create or replace function public.team_roster_is(
  p_team_id uuid,
  p_size    integer,
  p_members jsonb
)
returns boolean
language sql
stable
security invoker
set search_path = public, pg_catalog
as $$
  with live as (
    select s.person_id, s.position, s.is_captain
      from public.team_slots s
     where s.team_id = p_team_id
       and s.retired_at is null
       and s.person_id is not null
  ), asked as (
    select m.person_id, m.position, coalesce(m.is_captain, false) as is_captain
      from jsonb_to_recordset(p_members)
           as m(person_id uuid, position integer, is_captain boolean)
  )
  -- What is no list (absent, or JSON's own null) is asked first: a null gives no row, as an empty list
  -- does, and JSON's null raises in `asked`. EXCEPT reads two nulls as the same: two Reserves compare
  -- equal. A null size matches no team.
  select case when jsonb_typeof(p_members) = 'array' then
           exists (select 1 from public.teams tm where tm.id = p_team_id and tm.size = p_size)
           and not exists (select * from live except select * from asked)
           and not exists (select * from asked except select * from live)
         else false end;
$$;

comment on function public.team_roster_is(uuid, integer, jsonb) is
  'Whether a team''s size and its live members (Person, Slot number, Captain) are exactly these, in any order; false for a null size, and for members that are no list (0342).';

drop function if exists public.replace_team_members(uuid, integer, jsonb, jsonb, jsonb);

create or replace function public.replace_team_members(
  p_team_id  uuid,
  p_size     integer,
  p_members  jsonb,
  p_ratings  jsonb default '[]'::jsonb,
  p_accepts  jsonb default '[]'::jsonb,
  p_expected jsonb default null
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
  v_kept       uuid[];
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

  -- THE COMPARE. A new statement after the lock: it reads what a save committed while it waited.
  if p_expected is not null
     and not public.team_roster_is(p_team_id, (p_expected ->> 'size')::integer,
                                   p_expected -> 'members')
     and not public.team_roster_is(p_team_id, p_size, p_members) then
    raise exception using errcode = '23514',
      message = 'team_changed: the roster is not the one the caller read',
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

  -- A hit that names one of them waits at its commit (THE RACES).
  perform 1
     from public.team_slots s
    where s.team_id = p_team_id
      and s.retired_at is null
    order by s.id
      for update;

  v_kept := array(
    select s.id
      from public.team_slots s
      join jsonb_to_recordset(p_members) as m(person_id uuid, position integer)
        on m.person_id = s.person_id
       and m.position is not distinct from s.position
     where s.team_id = p_team_id
       and s.retired_at is null);

  update public.team_slots s
     set retired_at = now(),
         is_captain = false
   where s.team_id = p_team_id
     and s.retired_at is null
     and s.id <> all (v_kept)
     and (public.team_slot_is_referenced(s.id)
          or exists (select 1
                       from public.matches b
                      where p_team_id in (b.red_team_id, b.blue_team_id)
                        and (b.status in ('completed', 'running', 'paused')
                             or b.started_at is not null
                             or b.scheduled_at <= now())));

  -- Every row neither kept nor just retired. No reference is asked again (THE RACES).
  delete from public.team_slots s
   where s.team_id = p_team_id
     and s.retired_at is null
     and s.id <> all (v_kept);

  update public.teams
     set size = p_size,
         updated_at = now()
   where id = p_team_id;

  -- The live rows are the kept ones now. Off, then on: the index is checked row by row.
  update public.team_slots s
     set is_captain = false
   where s.team_id = p_team_id
     and s.retired_at is null
     and s.is_captain;
  update public.team_slots s
     set is_captain = true
    from jsonb_to_recordset(p_members) as m(person_id uuid, is_captain boolean)
   where s.team_id = p_team_id
     and s.retired_at is null
     and s.person_id = m.person_id
     and m.is_captain;

  -- In person_id order: two saves naming the same Persons meet on the first key (0291, THE RACES).
  insert into public.team_slots (team_id, tournament_id, position, person_id, is_captain)
  select p_team_id, v_tournament, m.position, m.person_id, coalesce(m.is_captain, false)
    from jsonb_to_recordset(p_members) as m(person_id uuid, position integer, is_captain boolean)
   where not exists (select 1
                       from public.team_slots s
                      where s.id = any (v_kept)
                        and s.person_id = m.person_id
                        and s.position is not distinct from m.position)
   order by m.person_id;

  -- A member who left loses her rating (0304, THE WRITE a). No member has a null Person:
  -- `team_member_gone` refused it above, so `not in` sees no null.
  delete from public.team_member_ratings r
   where r.team_id = p_team_id
     and r.person_id not in (select m.person_id
                               from jsonb_to_recordset(p_members) as m(person_id uuid));

  -- The rating of the day she was named: a row of the weapon sent stays as it is; a row of another
  -- weapon is replaced (THE WRITE b).
  insert into public.team_member_ratings (team_id, person_id, weapon, rating)
  select p_team_id, x.person_id, x.weapon, x.rating
    from jsonb_to_recordset(p_ratings) as x(person_id uuid, weapon text, rating numeric)
   where x.person_id in (select m.person_id
                           from jsonb_to_recordset(p_members) as m(person_id uuid))
  on conflict (team_id, person_id) do update
     set weapon = excluded.weapon,
         rating = excluded.rating,
         rated_at = now()
   where team_member_ratings.weapon is distinct from excluded.weapon;

  -- THE WRITE c.
  insert into public.team_rule_exceptions
         (team_id, kind, status, roster_key, rule_key, accepted_by_user_id)
  select p_team_id, a.kind, a.status, a.roster_key, a.rule_key, a.accepted_by_user_id
    from jsonb_to_recordset(p_accepts)
         as a(kind text, status text, roster_key text, rule_key text, accepted_by_user_id uuid)
  on conflict (team_id, kind) do update
     set status = excluded.status,
         roster_key = excluded.roster_key,
         rule_key = excluded.rule_key,
         accepted_by_user_id = excluded.accepted_by_user_id,
         accepted_at = now();
end;
$$;

comment on function public.replace_team_members(uuid, integer, jsonb, jsonb, jsonb, jsonb) is
  'Replaces a team''s live members and its size in one call, or refuses with a named reason (0291). Keeps unchanged rows and retires those with history (0298). Stores the ratings frozen for its new members and the acceptances sent with it (0304). Refuses a save whose expected roster is not the live one (0342).';

revoke all on function public.team_roster_is(uuid, integer, jsonb) from public;
revoke all on function public.replace_team_members(uuid, integer, jsonb, jsonb, jsonb, jsonb) from public;

-- Named explicitly: the image grants EXECUTE to these two by name, and a role-specific grant
-- survives a revoke aimed at PUBLIC (see 0184).
revoke execute on function public.team_roster_is(uuid, integer, jsonb) from anon, authenticated;
revoke execute on function public.replace_team_members(uuid, integer, jsonb, jsonb, jsonb, jsonb)
  from anon, authenticated;

grant execute on function public.team_roster_is(uuid, integer, jsonb) to service_role;
grant execute on function public.replace_team_members(uuid, integer, jsonb, jsonb, jsonb, jsonb)
  to service_role;

-- Prove it landed, from the catalog only (it also runs on production: no row is written).
do $$
declare
  wrong text;
begin
  select string_agg(f.signature, '; ') into wrong
    from (values
      ('public.replace_team_members(uuid, integer, jsonb, jsonb, jsonb, jsonb)', 'v'),
      ('public.team_roster_is(uuid, integer, jsonb)', 's')
    ) as f(signature, volatility)
   where not exists (select 1 from pg_proc p
                      where p.oid = to_regprocedure(f.signature)
                        and p.provolatile::text = f.volatility
                        and not p.prosecdef
                        and p.proconfig = array['search_path=public, pg_catalog']
                        and not has_function_privilege('anon', p.oid, 'execute')
                        and not has_function_privilege('authenticated', p.oid, 'execute')
                        and has_function_privilege('service_role', p.oid, 'execute'));
  if wrong is not null then
    raise exception '0342: a function is missing, has the wrong volatility, is not SECURITY INVOKER, has no pinned search_path, or is open to a web role: %', wrong;
  end if;
  if (select count(*) from pg_proc p
       where p.pronamespace = 'public'::regnamespace and p.proname = 'replace_team_members') <> 1 then
    raise exception '0342: the roster write has more than one signature';
  end if;
end
$$;

notify pgrst, 'reload schema';
