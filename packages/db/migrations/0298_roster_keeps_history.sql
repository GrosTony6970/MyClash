-- 0298: a team's roster write keeps unchanged rows and retires history (team Tournaments, slice 2a;
-- rulings 1181, 1194, 1197).
--
-- Ben was on the piste for Lyon, and a hit names his row of the team (0297). The organiser then
-- names David in Ben's place. 0291 deletes every live row and writes the roster again: no hit could
-- name a row of it, and a save that changes nothing would lose the row of every hit. From now on
-- a row that has history stays, marked as of a member who left.
--
-- WHAT CHANGES.
--   1. `replace_team_members`, its signature, its lock on the team and its six refusals as 0291. What
--      it then writes:
--        a. It locks the team's live rows FOR UPDATE (THE RACES).
--        b. A live row whose Person and number are sent again is KEPT, with its id: the same Person
--           on the same Slot, or the same Reserve. A Person who changes number gets a new row: each
--           stamp says the number of its own moment.
--        c. Every other live row is RETIRED (`retired_at` set, its captain mark off) when a hit, a
--           card, a protest or a line-up names it, or when the team has a Match that is completed,
--           in play (`running`, `paused`), started, or whose planned time has come (ruling 1194: a
--           Match that ended with no line-up and no stamp is told by the roster of its start, or
--           with no start of its planned time, so the roster of that time must still be there). A
--           result typed at 18:00 for a bout planned at 10:00 is told by the 10:00 roster, also when
--           a member was replaced at 12:00. A voided Match counts too when it started or its
--           planned time came: the safe side, a row kept. Then every other one is DELETED: a row
--           goes only while every Match of the team is still to come.
--        d. The size, then the captain mark: off every kept row, then on the one sent, in two
--           statements, because `team_slots_one_captain` is checked row by row.
--        e. The new members are inserted in `person_id` order.
--      0291 says "`retired_at` is never set": no longer.
--   2. `team_slot_is_referenced`: is this row named by one of the five keys on `team_slots`? The one
--      place that lists them. The cascade probe reads the keys from the catalog and compares.
--   3. `release_person_team_rows(p_person_id)`, for the force delete of a Person (ruling 1181). A row
--      a hit, a card, a protest or a line-up names stays with no Person, no captain mark, and
--      retired (a row retired before keeps its date): the hits stay, the name goes. Every other row
--      of the Person is deleted, the retired ones too: a data removal keeps only what a hit needs
--      (ruling 1197). So a retired row with no Person is a removed member: the roster write names
--      a Person on every row it inserts.
--   4. `team_slots_seat_or_reserve` (0281) takes a retired row with neither number nor Person: a
--      Reserve whose name was removed. A live row with neither is still refused.
--
-- THE RACES. The five keys are checked at commit (0296, 0297): a writer takes its FOR KEY SHARE on
-- the row it names when it commits.
--   A hit naming Ben's row against a save that drops him. The hit commits first: the save reads it
--   and retires the row. It commits during the save: the save's FOR UPDATE makes it wait, then the
--   row is gone and the hit's commit fails 23503 (the API sends it again with no stamp). Without the
--   lock it would commit between the save's read and its delete, and the SAVE would fail.
--   A new line-up row, a card and a protest wait on the TEAM row: their key on `teams` is checked at
--   once. The same end. An overwrite of a stored turn (`record_match_lineup`'s ON CONFLICT DO
--   UPDATE) does not change `team_id`, so it takes no lock on the team: it waits at its COMMIT, on
--   the member's row, as a hit does. The same end (the API sends it again with "who" cleared).
--   A force delete takes no team lock: its own FOR UPDATE on the Person's rows is what every writer
--   waits on. In id order, so two of them on one Person never deadlock.
--   The retire is before the delete, in two statements, and the delete asks nothing again: a second
--   read could keep a dropped member as live.
--   A Match that starts, completes or reaches its planned time during the save can miss ruling 1194:
--   the save read it before. The API refuses a save while a Match of the team runs, so it is a
--   Start, a result typed for a bout with no planned time, or a planned time, at that instant.
--   The colour swap of a Match (0297) waits for a save of one of its teams, or makes it wait, on the
--   team row: its keys on `teams` are checked first. A force delete takes no team lock: against a
--   swap of a Match whose hits name two rows of that Person, each can hold a row the other wants.
--   Postgres ends one (40P01), which writes nothing, and the organiser sends it again. Until 0300, so
--   can a save of a team that is no longer a side, whose rows voided hits still name.
--   What 0291 says of two saves at once stays true: a kept row is not written to
--   `team_slots_one_team_per_person`, and the new ones are in `person_id` order.
--
-- WHAT DOES NOT CHANGE. No table, column, index or rule. `created_at` of a kept row: when the member
-- joined. The score: no ruleset reads a roster. No row is written by this migration.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- As 0291, for the three functions: SECURITY INVOKER, search_path pinned, and all three grant
-- statements. The API calls them only through the service-role client. The Supabase image grants
-- EXECUTE to anon and authenticated BY NAME on every new function, so they are revoked by name
-- (0184). No web role writes `team_slots` (0281, 0247).

-- A guard: this migration writes no row, so no deferred check is pending. Keys of the table are
-- DEFERRED (0281), and an ALTER behind a pending check would fail 55006 if a row were written above.
set constraints all immediate;

alter table public.team_slots
  drop constraint if exists team_slots_seat_or_reserve,
  add constraint team_slots_seat_or_reserve
    check (position is not null or person_id is not null or retired_at is not null);

-- STABLE: in an UPDATE it reads the snapshot of that statement, as its own WHERE does.
create or replace function public.team_slot_is_referenced(p_slot_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = public, pg_catalog
as $$
  select exists (select 1 from public.exchanges e where e.red_team_slot_id = p_slot_id)
      or exists (select 1 from public.exchanges e where e.blue_team_slot_id = p_slot_id)
      or exists (select 1 from public.match_lineups l where l.team_slot_id = p_slot_id)
      or exists (select 1 from public.match_penalties c where c.team_slot_id = p_slot_id)
      or exists (select 1 from public.match_protests r where r.team_slot_id = p_slot_id);
$$;

comment on function public.team_slot_is_referenced(uuid) is
  'Does a hit, a card, a protest or a line-up name this row of a team (0298)?';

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
end;
$$;

comment on function public.replace_team_members(uuid, integer, jsonb) is
  'Replaces a team''s live members and its size in one call, or refuses with a named reason (0291). Keeps unchanged rows and retires those with history (0298).';

create or replace function public.release_person_team_rows(p_person_id uuid)
returns void
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
begin
  -- The only lock a writer that names one of them waits on (THE RACES).
  perform 1
     from public.team_slots s
    where s.person_id = p_person_id
    order by s.id
      for update;

  update public.team_slots s
     set person_id  = null,
         is_captain = false,
         retired_at = coalesce(s.retired_at, now())
   where s.person_id = p_person_id
     and public.team_slot_is_referenced(s.id);

  -- The rows that still name the Person: those nothing names.
  delete from public.team_slots
   where person_id = p_person_id;
end;
$$;

comment on function public.release_person_team_rows(uuid) is
  'Takes a Person off every team: a row a hit, a card, a protest or a line-up names stays with no Person, the others go (0298).';

revoke all on function public.team_slot_is_referenced(uuid)
  from public;
revoke all on function public.replace_team_members(uuid, integer, jsonb)
  from public;
revoke all on function public.release_person_team_rows(uuid)
  from public;

-- Named explicitly: the image grants EXECUTE to these two by name, and a role-specific grant
-- survives a revoke aimed at PUBLIC (see 0184).
revoke execute on function public.team_slot_is_referenced(uuid)
  from anon, authenticated;
revoke execute on function public.replace_team_members(uuid, integer, jsonb)
  from anon, authenticated;
revoke execute on function public.release_person_team_rows(uuid)
  from anon, authenticated;

grant execute on function public.team_slot_is_referenced(uuid)
  to service_role;
grant execute on function public.replace_team_members(uuid, integer, jsonb)
  to service_role;
grant execute on function public.release_person_team_rows(uuid)
  to service_role;

-- Prove it landed, from the catalog only (it also runs on production: no row is written). The check
-- by its exact text; the keys on `team_slots`, the five the function asks; each function's posture,
-- once.
do $$
declare
  wrong text;
begin
  select coalesce(
           (select pg_get_constraintdef(c.oid) from pg_constraint c
             where c.conrelid = 'public.team_slots'::regclass
               and c.conname = 'team_slots_seat_or_reserve'),
           'missing') into wrong;
  if wrong <> 'CHECK ((("position" IS NOT NULL) OR (person_id IS NOT NULL) OR (retired_at IS NOT NULL)))' then
    raise exception '0298: team_slots_seat_or_reserve is not as written: %', wrong;
  end if;

  select string_agg(c.conname, ', ' order by c.conname) into wrong
    from pg_constraint c
   where c.contype = 'f'
     and c.confrelid = 'public.team_slots'::regclass;
  if wrong is distinct from 'exchanges_blue_team_slot_id_fkey, exchanges_red_team_slot_id_fkey, match_lineups_team_slot_id_fkey, match_penalties_team_slot_id_fkey, match_protests_team_slot_id_fkey' then
    raise exception '0298: the keys on team_slots are not the five team_slot_is_referenced asks: %', wrong;
  end if;

  select string_agg(f.signature, '; ') into wrong
    from (values
      ('public.team_slot_is_referenced(uuid)', 's'),
      ('public.replace_team_members(uuid, integer, jsonb)', 'v'),
      ('public.release_person_team_rows(uuid)', 'v')
    ) as f(signature, volatility)
   where not exists (select 1 from pg_proc p
                      where p.oid = f.signature::regprocedure
                        and p.provolatile::text = f.volatility
                        and not p.prosecdef
                        and p.proconfig = array['search_path=public, pg_catalog']
                        and not has_function_privilege('anon', p.oid, 'execute')
                        and not has_function_privilege('authenticated', p.oid, 'execute')
                        and has_function_privilege('service_role', p.oid, 'execute'));
  if wrong is not null then
    raise exception '0298: a function has the wrong volatility, is not SECURITY INVOKER, has no pinned search_path, or is open to a web role: %', wrong;
  end if;
  select string_agg(n.name, ', ') into wrong
    from (values
      ('team_slot_is_referenced'), ('replace_team_members'), ('release_person_team_rows')
    ) as n(name)
   where (select count(*) from pg_proc p
           where p.pronamespace = 'public'::regnamespace and p.proname = n.name) <> 1;
  if wrong is not null then
    raise exception '0298: a function has more than one signature: %', wrong;
  end if;
end
$$;

notify pgrst, 'reload schema';
