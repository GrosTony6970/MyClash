-- 0322: a phase must be in its Tournament's format, and a format keeps the phases that exist (the
-- Tournament wizard, S3, "the format cards"; spec `docs/superpowers/specs/2026-12-16-format-cards-design.md`,
-- ADR-024).
--
-- Marie picks "Swiss, then single elimination" on a card. Her format now says which phase types her
-- Tournament may have: a Swiss phase and a single elimination, never Pools or a double elimination.
-- The API refuses a phase outside the format before it writes anything; this migration is the
-- backstop for the race the API cannot see (one organiser takes the bracket out of the format while
-- another generates it).
--
-- WHAT CHANGES.
--   1. `format_phase_types(jsonb) returns text[]`: the phase types a stored format runs. The SQL twin
--      of `phaseTypesOf` (`@myclash/types/tournament-format`), pinned to it by the cascade probe over
--      every card (`scripts/lib/format-cards-probe.mjs` reads `format-cards.fixture.json`). Null, and
--      a format stored before S3 with no `start` or `ending`, read as Pools then single elimination.
--   2. `phase_fits_entrant_kind()` (0290, 0313) is written again. After its three checks, in the same
--      order, it refuses a phase whose type its format does not run (`phase_not_in_format:`). Kept
--      after the team check: a team Tournament asking for a double elimination or a Swiss phase is
--      still refused as a team (`team-kind-race.mjs` reads that name first).
--   3. `format_fits_phases()` (0313) is written again. After its two checks, it refuses a format
--      that drops the type of a phase that exists (`format_drops_phase:`): decision 19, a part of the
--      format changes only until its phase exists.
--   4. `tournaments_format_shape` is replaced: beside `poolRounds`, a `start` and an `ending` among
--      their values when present (absent: a format stored before S3), and two or three rounds only
--      with a start of Pools or none given (`rounds_need_pools`).
--   5. `tournaments_team_one_pool_round` becomes `tournaments_team_format`: a team Tournament has one
--      pool round, no Swiss start and no double elimination (0290's rule, now on its format too).
--   Each refusal raises `check_violation` (23514) with its name first in the message, as 0313's:
--   the API's `entrantKindRefusal` matches the prefix and answers 409 `{ reason }`.
--
-- THE RACE is 0313's: the phase trigger reads the Tournament FOR SHARE, a change of format holds it
-- FOR NO KEY UPDATE, so the later of the two reads the committed other. READ COMMITTED.
--
-- WHAT DOES NOT CHANGE. No data, no table, no RLS rule: `format_json` was public by design (0313);
-- the web roles still write neither table (0247).
--
-- ── Security posture ────────────────────────────────────────────────────────
-- Three functions, SECURITY INVOKER, pinned search_path, closed to the web roles (execute revoked
-- from public, anon and authenticated, granted to service_role). No new table.

create or replace function public.format_phase_types(p_format jsonb)
returns text[]
language sql
immutable
security invoker
set search_path = public, pg_catalog
as $$
  select array_remove(array[
    case when coalesce(p_format ->> 'start', 'pools') in ('pools', 'pools-swiss') then 'pool' end,
    case when coalesce(p_format ->> 'start', 'pools') in ('swiss', 'pools-swiss') then 'swiss' end,
    nullif(coalesce(p_format ->> 'ending', 'single_elim'), 'none')
  ], null);
$$;

comment on function public.format_phase_types(jsonb) is
  'The phase types a stored Tournament format runs; null and a format before S3 read as Pools then single elimination (0322; twin of phaseTypesOf).';

revoke execute on function public.format_phase_types(jsonb) from public, anon, authenticated;
grant execute on function public.format_phase_types(jsonb) to service_role;

create or replace function public.phase_fits_entrant_kind()
returns trigger
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_kind text;
  v_format jsonb;
  v_rounds integer;
begin
  select t.entrant_kind, t.format_json, coalesce((t.format_json ->> 'poolRounds')::integer, 1)
    into v_kind, v_format, v_rounds
    from public.tournaments t
   where t.id = new.tournament_id
     for share;
  -- Only the owner and service_role write this table (0247), so "not found" means no row: the
  -- foreign key refuses it (23503).
  if not found then
    return new;
  end if;
  if v_kind = 'team' and new.type in ('double_elim', 'swiss') then
    raise exception 'phase_fits_entrant_kind: a team Tournament takes no % phase, and Tournament % is a team one',
      new.type, new.tournament_id
      using errcode = 'check_violation', constraint = 'phase_fits_entrant_kind',
            table = tg_table_name, schema = tg_table_schema;
  end if;
  if new.type = 'pool' and new.round > v_rounds then
    raise exception 'pool_round_above_format: Tournament % has % pool round(s), so it takes no Pool phase of round %',
      new.tournament_id, v_rounds, new.round
      using errcode = 'check_violation', constraint = 'pool_round_above_format',
            table = tg_table_name, schema = tg_table_schema;
  end if;
  if new.type = 'swiss' and v_rounds > 1 then
    raise exception 'swiss_with_pool_rounds: Tournament % has % pool rounds, and a Swiss phase follows one round only',
      new.tournament_id, v_rounds
      using errcode = 'check_violation', constraint = 'swiss_with_pool_rounds',
            table = tg_table_name, schema = tg_table_schema;
  end if;
  if new.type <> all(public.format_phase_types(v_format)) then
    raise exception 'phase_not_in_format: the format of Tournament % runs no % phase',
      new.tournament_id, new.type
      using errcode = 'check_violation', constraint = 'phase_not_in_format',
            table = tg_table_name, schema = tg_table_schema;
  end if;
  return new;
end;
$$;

comment on function public.phase_fits_entrant_kind() is
  'Holds a phase''s Tournament FOR SHARE; refuses a double elimination or Swiss phase on a team Tournament (0290), a Pool phase above the format''s rounds, a Swiss phase beside several rounds (0313), and a phase whose type the format does not run (0322).';

create or replace function public.format_fits_phases()
returns trigger
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_rounds integer := coalesce((new.format_json ->> 'poolRounds')::integer, 1);
  v_highest integer;
  v_dropped text;
begin
  select max(p.round) into v_highest
    from public.phases p
   where p.tournament_id = new.id and p.type = 'pool';
  if v_highest > v_rounds then
    raise exception 'format_below_rounds: Tournament % has a Pool phase of round %, so its format keeps % pool rounds at least',
      new.id, v_highest, v_highest
      using errcode = 'check_violation', constraint = 'format_below_rounds',
            table = tg_table_name, schema = tg_table_schema;
  end if;
  if v_rounds > 1 and exists (select 1 from public.phases p
                               where p.tournament_id = new.id and p.type = 'swiss') then
    raise exception 'swiss_with_pool_rounds: Tournament % has a Swiss phase, so it keeps one pool round',
      new.id
      using errcode = 'check_violation', constraint = 'swiss_with_pool_rounds',
            table = tg_table_name, schema = tg_table_schema;
  end if;
  select p.type into v_dropped
    from public.phases p
   where p.tournament_id = new.id
     and p.type <> all(public.format_phase_types(new.format_json))
   order by p.type
   limit 1;
  if v_dropped is not null then
    raise exception 'format_drops_phase: Tournament % has a % phase, so its format keeps it',
      new.id, v_dropped
      using errcode = 'check_violation', constraint = 'format_drops_phase',
            table = tg_table_name, schema = tg_table_schema;
  end if;
  return new;
end;
$$;

comment on function public.format_fits_phases() is
  'Refuses a Tournament format below the highest Pool round that exists, several pool rounds beside a Swiss phase (0313), and a format that drops the type of a phase that exists (0322).';

-- The two trigger functions keep 0313's grants and triggers: `create or replace` keeps both. Said
-- again so a reader of this file alone sees the posture.
revoke execute on function public.phase_fits_entrant_kind() from public, anon, authenticated;
grant execute on function public.phase_fits_entrant_kind() to service_role;
revoke execute on function public.format_fits_phases() from public, anon, authenticated;
grant execute on function public.format_fits_phases() to service_role;

alter table public.tournaments drop constraint if exists tournaments_format_shape;
alter table public.tournaments add constraint tournaments_format_shape check (
  format_json is null or (
    jsonb_typeof(format_json) = 'object'
    and format_json ->> 'poolRounds' in ('1', '2', '3')
    and coalesce(format_json ->> 'start', 'pools') in ('pools', 'swiss', 'pools-swiss', 'none')
    and coalesce(format_json ->> 'ending', 'single_elim') in ('none', 'single_elim', 'double_elim')
    and (format_json ->> 'poolRounds' = '1' or coalesce(format_json ->> 'start', 'pools') = 'pools')));

alter table public.tournaments drop constraint if exists tournaments_team_one_pool_round;
alter table public.tournaments drop constraint if exists tournaments_team_format;
alter table public.tournaments add constraint tournaments_team_format check (
  entrant_kind <> 'team' or (
    coalesce(format_json ->> 'poolRounds', '1') = '1'
    and coalesce(format_json ->> 'start', 'pools') in ('pools', 'none')
    and coalesce(format_json ->> 'ending', 'single_elim') <> 'double_elim'));

-- Prove it landed, from the catalog only (it also runs on production: no row is written). The three
-- functions closed to the web roles and SECURITY INVOKER; the twin IMMUTABLE and answering a format
-- before S3 as Pools then single elimination; the old team CHECK gone, the two new ones there.
do $$
begin
  if (select count(*) from pg_proc p
       where p.pronamespace = 'public'::regnamespace
         and p.proname in ('phase_fits_entrant_kind', 'format_fits_phases', 'format_phase_types')
         and not p.prosecdef
         and not has_function_privilege('anon', p.oid, 'execute')
         and not has_function_privilege('authenticated', p.oid, 'execute')) <> 3 then
    raise exception '0322: a function is SECURITY DEFINER, or open to a web role';
  end if;
  if (select p.provolatile from pg_proc p
       where p.pronamespace = 'public'::regnamespace and p.proname = 'format_phase_types') <> 'i' then
    raise exception '0322: format_phase_types is not IMMUTABLE';
  end if;
  if public.format_phase_types(null) is distinct from array['pool', 'single_elim']
     or public.format_phase_types('{"poolRounds": 2}'::jsonb) is distinct from array['pool', 'single_elim']
     or public.format_phase_types('{"start": "pools-swiss", "ending": "double_elim"}'::jsonb)
          is distinct from array['pool', 'swiss', 'double_elim']
     or public.format_phase_types('{"start": "none", "ending": "none"}'::jsonb) is distinct from array[]::text[] then
    raise exception '0322: format_phase_types does not read a format as phaseTypesOf does';
  end if;
  if exists (select 1 from pg_constraint
              where conrelid = 'public.tournaments'::regclass
                and conname = 'tournaments_team_one_pool_round') then
    raise exception '0322: tournaments_team_one_pool_round is still there';
  end if;
  if (select count(*) from pg_constraint
       where conrelid = 'public.tournaments'::regclass
         and conname in ('tournaments_team_format', 'tournaments_format_shape')
         and contype = 'c') <> 2 then
    raise exception '0322: tournaments_team_format or tournaments_format_shape is missing';
  end if;
end
$$;

notify pgrst, 'reload schema';
