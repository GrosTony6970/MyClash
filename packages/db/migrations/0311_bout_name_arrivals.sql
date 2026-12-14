-- 0311: a note is written when a name enters a bout or a team (Tournament wizard track, S2 part 1,
-- "referees without names"; decisions 37, 39 and 42 of 2026-12-13).
--
-- On Friday Marie prepares Sunday's bracket and puts Paul on semi-final 1 as its referee. On Sunday
-- Paul wins his quarter-final, so his name enters semi-final 1: he cannot referee it any more. The
-- worker must look at his duties again, whatever put his name there: a result, a correction, a
-- forfeit, a bye, a Swiss pairing, a reserve, a seat moved in a Pool, a hand-made bout, a team's
-- members. No list of doors can be complete, so the database writes the note.
--
-- WHAT CHANGES.
--   1. `bout_name_arrivals`: one row per name that entered, read by the worker
--      (`apps/api/src/modules/referees/name-arrivals.service.ts`), which checks the Persons' duties
--      and deletes the row. It is a queue, not a record: the organiser never sees it. Two shapes,
--      by its check: a side of a bout (a Registration or a team), or a member of a team.
--      `next_try_at` starts 10 seconds ahead: a Swiss round gets its times a moment after its
--      names, and a restored archive takes its notes back before its referees come in
--      (`apps/api/src/modules/exports/archive-name-arrivals.ts`).
--   2. `note_bout_names`, AFTER INSERT OR UPDATE OF the four side columns ON `matches`, for a bout
--      that waits to be fought (`status = 'scheduled'`): one note per side the bout did not have
--      before. The two old sides are compared together, so a colour swap (0294) brings no new name.
--      A cleared side writes nothing, nor does the same side written again.
--   3. `note_team_member`, AFTER INSERT ON `team_slots`, for a live seat with a Person. The roster
--      write (0304) inserts only the rows it did not keep, so a roster saved with no change writes
--      nothing. A member moved to another seat is written again and noted again: she is checked
--      once more, for nothing.
--
-- THE KEYS. Every key CASCADEs, so a delete of the Event, the bout, the Registration, the team or
-- the Person takes the note and is never refused by it (the trigger-order trap of 0237 is about
-- keys that refuse). One index per key, and one on `next_try_at`, the worker's read.
--
-- THE PAD. A result is saved in one statement with the winner's advance after it: this adds one
-- insert to that second write and nothing else waits (hard rule 3).
--
-- WHAT DOES NOT CHANGE. No existing row, column, rule or grant.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- One new table, RLS on and NO rule: closed, on purpose (hard rule 4). Every write is revoked from
-- both web roles and PUBLIC by this migration itself, as 0304 does. No publication. Two trigger
-- functions, SECURITY INVOKER, search_path pinned, closed to the web roles by name (the image
-- grants EXECUTE to them by name, 0184). They run as the writer, the API's service role.

create table if not exists public.bout_name_arrivals (
  id              uuid primary key default gen_random_uuid(),
  event_id        uuid not null references public.events (id) on delete cascade,
  match_id        uuid references public.matches (id) on delete cascade,
  registration_id uuid references public.registrations (id) on delete cascade,
  team_id         uuid references public.teams (id) on delete cascade,
  person_id       uuid references public.persons (id) on delete cascade,
  attempts        integer not null default 0,
  next_try_at     timestamptz not null default now() + interval '10 seconds',
  constraint bout_name_arrivals_shape check (
    (match_id is not null and num_nonnulls(registration_id, team_id) = 1 and person_id is null)
    or (match_id is null and registration_id is null and team_id is not null and person_id is not null)
  )
);

create index if not exists bout_name_arrivals_next_try_at_idx
  on public.bout_name_arrivals (next_try_at);
create index if not exists bout_name_arrivals_event_id_idx
  on public.bout_name_arrivals (event_id);
create index if not exists bout_name_arrivals_match_id_idx
  on public.bout_name_arrivals (match_id);
create index if not exists bout_name_arrivals_registration_id_idx
  on public.bout_name_arrivals (registration_id);
create index if not exists bout_name_arrivals_team_id_idx
  on public.bout_name_arrivals (team_id);
create index if not exists bout_name_arrivals_person_id_idx
  on public.bout_name_arrivals (person_id);

comment on table public.bout_name_arrivals is
  'A name that entered a bout or a team, until the worker has checked that Person''s referee duties (0311). A queue: only the API reads it and empties it.';
comment on column public.bout_name_arrivals.next_try_at is
  'Not read before this time: 10 seconds after the name came, later after each failed check.';

alter table public.bout_name_arrivals enable row level security;

revoke insert, update, delete on table public.bout_name_arrivals
  from anon, authenticated, public;

create or replace function public.note_bout_names()
returns trigger
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  -- An id is one Registration or one team, never both: the two kinds share one list.
  v_before uuid[] := '{}';
begin
  if tg_op = 'UPDATE' then
    v_before := array_remove(
      array[old.red_registration_id, old.blue_registration_id, old.red_team_id, old.blue_team_id],
      null);
  end if;

  insert into public.bout_name_arrivals (event_id, match_id, registration_id, team_id)
  select t.event_id, new.id, side.registration_id, side.team_id
    from (values (new.red_registration_id, new.red_team_id),
                 (new.blue_registration_id, new.blue_team_id)) as side(registration_id, team_id)
    join public.phases p on p.id = new.phase_id
    join public.tournaments t on t.id = p.tournament_id
   where coalesce(side.registration_id, side.team_id) is not null
     and coalesce(side.registration_id, side.team_id) <> all (v_before);

  return null;
end;
$$;

comment on function public.note_bout_names() is
  'Notes each side a bout did not have before, for the worker to check that Person''s referee duties (0311).';

create or replace function public.note_team_member()
returns trigger
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
begin
  insert into public.bout_name_arrivals (event_id, team_id, person_id)
  select t.event_id, new.team_id, new.person_id
    from public.tournaments t
   where t.id = new.tournament_id;

  return null;
end;
$$;

comment on function public.note_team_member() is
  'Notes a Person who takes a seat of a team, for the worker to check her referee duties (0311).';

revoke all on function public.note_bout_names() from public;
revoke all on function public.note_team_member() from public;

-- Named explicitly: the image grants EXECUTE to these two by name, and a role-specific grant
-- survives a revoke aimed at PUBLIC (see 0184).
revoke execute on function public.note_bout_names() from anon, authenticated;
revoke execute on function public.note_team_member() from anon, authenticated;

grant execute on function public.note_bout_names() to service_role;
grant execute on function public.note_team_member() to service_role;

drop trigger if exists note_bout_names on public.matches;
create trigger note_bout_names
  after insert or update of red_registration_id, blue_registration_id, red_team_id, blue_team_id
  on public.matches
  for each row
  when (new.status = 'scheduled')
  execute function public.note_bout_names();

drop trigger if exists note_team_member on public.team_slots;
create trigger note_team_member
  after insert on public.team_slots
  for each row
  when (new.person_id is not null and new.retired_at is null)
  execute function public.note_team_member();

-- Prove it landed, from the catalog only (it also runs on production: no row is written).
do $$
declare
  wrong text;
begin
  -- tgtype: ROW (1) + INSERT (4) = 5, with UPDATE (16) = 21; no BEFORE (2).
  select string_agg(r.name || ' is ' || coalesce(
           (select tr.tgtype || ' ' || tr.tgenabled::text || ' '
                   || coalesce((select string_agg(a.attname, ',' order by a.attname)
                                  from unnest(tr.tgattr) as k(attnum)
                                  join pg_attribute a on a.attrelid = tr.tgrelid and a.attnum = k.attnum), '')
                   || ' ' || coalesce(substring(pg_get_triggerdef(tr.oid) from 'WHEN \((.*)\) EXECUTE'), '')
              from pg_trigger tr
             where tr.tgrelid = r.tbl::regclass and tr.tgname = r.name and not tr.tgisinternal
               and tr.tgfoid = to_regprocedure('public.' || r.name || '()')),
           'missing'), '; ') into wrong
    from (values
      ('public.matches', 'note_bout_names',
       '21 O blue_registration_id,blue_team_id,red_registration_id,red_team_id '
       '(new.status = ''scheduled''::text)'),
      ('public.team_slots', 'note_team_member',
       '5 O  ((new.person_id IS NOT NULL) AND (new.retired_at IS NULL))')
    ) as r(tbl, name, def)
   where (select tr.tgtype || ' ' || tr.tgenabled::text || ' '
                 || coalesce((select string_agg(a.attname, ',' order by a.attname)
                                from unnest(tr.tgattr) as k(attnum)
                                join pg_attribute a on a.attrelid = tr.tgrelid and a.attnum = k.attnum), '')
                 || ' ' || coalesce(substring(pg_get_triggerdef(tr.oid) from 'WHEN \((.*)\) EXECUTE'), '')
            from pg_trigger tr
           where tr.tgrelid = r.tbl::regclass and tr.tgname = r.name and not tr.tgisinternal
             and tr.tgfoid = to_regprocedure('public.' || r.name || '()'))
         is distinct from r.def;
  if wrong is not null then
    raise exception '0311: a trigger is not as written: %', wrong;
  end if;

  if not exists (select 1 from pg_class c
                  where c.oid = 'public.bout_name_arrivals'::regclass and c.relrowsecurity)
     or exists (select 1 from pg_policy p where p.polrelid = 'public.bout_name_arrivals'::regclass)
     or exists (select 1
                  from (values ('anon'), ('authenticated')) as r(role),
                       (values ('INSERT'), ('UPDATE'), ('DELETE')) as w(verb)
                 where has_table_privilege(r.role, 'public.bout_name_arrivals', w.verb))
     or exists (select 1 from pg_publication_tables pt
                 where pt.pubname = 'supabase_realtime' and pt.schemaname = 'public'
                   and pt.tablename = 'bout_name_arrivals') then
    raise exception '0311: bout_name_arrivals is not closed (RLS off, a rule, a web write or published)';
  end if;

  select string_agg(f.signature, '; ') into wrong
    from (values ('public.note_bout_names()'), ('public.note_team_member()')) as f(signature)
   where not exists (select 1 from pg_proc p
                      where p.oid = to_regprocedure(f.signature)
                        and p.provolatile = 'v'
                        and not p.prosecdef
                        and p.proconfig = array['search_path=public, pg_catalog']
                        and not has_function_privilege('anon', p.oid, 'execute')
                        and not has_function_privilege('authenticated', p.oid, 'execute')
                        and has_function_privilege('service_role', p.oid, 'execute'));
  if wrong is not null then
    raise exception '0311: a function is missing, has the wrong volatility, is not SECURITY INVOKER, has no pinned search_path, or is open to a web role: %', wrong;
  end if;
end
$$;

notify pgrst, 'reload schema';
