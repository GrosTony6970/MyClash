-- 0313: a Tournament stores its format, and a Pool phase its round (the Tournament wizard, S2 part
-- 2, "two or three pool rounds"; spec `docs/superpowers/specs/2026-12-13-pool-rounds-design.md`).
--
-- Marie runs 40 Fighters in 4 Pools on Saturday morning, the best 24 again in new Pools in the
-- afternoon, and a bracket on Sunday. Each pool round is its own Pool phase; the Tournament's format
-- says how many rounds there are, who goes on after each, and the ranking card.
--
-- WHAT CHANGES.
--   1. `tournaments.format_json` (jsonb, null = one round). The database checks its shape only as
--      far as its readers need: an object whose `poolRounds` is 1, 2 or 3
--      (`tournaments_format_shape`). The API's Zod schema checks the rest; a reader that finds
--      anything else throws (`tournamentFormatOf`, `@myclash/types/tournament-format`). A team
--      Tournament has one pool round (`tournaments_team_one_pool_round`).
--   2. `phases.round` (smallint, 1 to 3, default 1) and `phases.drawn_at` (when a later round got its
--      names; null for round 1 and for a round prepared and not drawn). Only a Pool phase has a round
--      other than 1 (`phases_round_known`). One Pool phase per Tournament and round
--      (`phases_one_pool_phase_per_round`): it also closes a hole, as nothing stopped two Pool
--      phases before.
--   3. `phase_fits_entrant_kind()` (0290) is written again. Its one read of the Tournament, FOR
--      SHARE, takes `format_json` too, and it fires on a change of `round`. Beside 0290's refusal it
--      refuses a Pool phase whose round is above the format's (`pool_round_above_format:`), and a
--      Swiss phase when the format has several rounds (`swiss_with_pool_rounds:`): spec, call 7.
--   4. `format_fits_phases()`, BEFORE UPDATE OF format_json on `tournaments` when the value changes:
--      it refuses a format below the highest Pool round that exists (`format_below_rounds:`), and
--      several rounds while a Swiss phase exists (`swiss_with_pool_rounds:`).
--   Each refusal raises `check_violation` (23514) with its name as the constraint and first in the
--   message: PostgREST does not pass the constraint on, so the API's `entrantKindRefusal`
--   (`apps/api/src/common/entrant-kind-refusal.ts`) matches the prefix and answers 409.
--
-- THE RACE. A phase and a change of format can arrive at once. A running change of format holds the
-- Tournament's row FOR NO KEY UPDATE, which conflicts with the phase trigger's FOR SHARE: the phase
-- waits, then reads the format as the change left it. A phase already being written holds its FOR
-- SHARE, so the change of format waits for it to take the row (a BEFORE trigger runs once the row is
-- locked), and its trigger then reads the committed phase. (A phase's foreign key alone takes only
-- FOR KEY SHARE, which an update of `format_json` does not wait for.) READ COMMITTED, as 0290.
--
-- WHAT DOES NOT CHANGE. No data: every phase there is gets round 1, every Tournament no format.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- Two columns on each of two tables whose RLS and rules are as they were: the web roles write
-- neither table (0247), and an anon read of a Tournament already shows its settings. One new trigger
-- function and one rewritten, SECURITY INVOKER, pinned search_path, closed to the web roles
-- (execute revoked from public, anon and authenticated, granted to service_role). No new table.

alter table public.tournaments add column if not exists format_json jsonb;
alter table public.tournaments drop constraint if exists tournaments_format_shape;
alter table public.tournaments add constraint tournaments_format_shape check (
  format_json is null or (
    jsonb_typeof(format_json) = 'object' and format_json ->> 'poolRounds' in ('1', '2', '3')));
alter table public.tournaments drop constraint if exists tournaments_team_one_pool_round;
alter table public.tournaments add constraint tournaments_team_one_pool_round check (
  entrant_kind <> 'team' or coalesce(format_json ->> 'poolRounds', '1') = '1');

alter table public.phases add column if not exists round smallint not null default 1;
alter table public.phases add column if not exists drawn_at timestamptz;
alter table public.phases drop constraint if exists phases_round_known;
alter table public.phases add constraint phases_round_known check (
  round between 1 and 3 and (type = 'pool' or round = 1));
create unique index if not exists phases_one_pool_phase_per_round
  on public.phases (tournament_id, round) where type = 'pool';

comment on column public.tournaments.format_json is
  'The pool rounds, who goes on after each and the ranking card (TournamentFormat, @myclash/types/tournament-format); null = one round (0313).';
comment on column public.phases.round is
  'The pool round of a Pool phase, 1 to 3; 1 for any other phase (0313).';
comment on column public.phases.drawn_at is
  'When a later pool round got its names; null for round 1 and for a round prepared and not drawn (0313).';

create or replace function public.phase_fits_entrant_kind()
returns trigger
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_kind text;
  v_rounds integer;
begin
  select t.entrant_kind, coalesce((t.format_json ->> 'poolRounds')::integer, 1)
    into v_kind, v_rounds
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
  return new;
end;
$$;

comment on function public.phase_fits_entrant_kind() is
  'Holds a phase''s Tournament FOR SHARE; refuses a double elimination or Swiss phase on a team Tournament (0290), a Pool phase above the format''s rounds, and a Swiss phase beside several rounds (0313).';

revoke execute on function public.phase_fits_entrant_kind() from public, anon, authenticated;
grant execute on function public.phase_fits_entrant_kind() to service_role;

drop trigger if exists phase_fits_entrant_kind on public.phases;
create trigger phase_fits_entrant_kind
  before insert or update of tournament_id, type, round on public.phases
  for each row
  execute function public.phase_fits_entrant_kind();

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
  return new;
end;
$$;

comment on function public.format_fits_phases() is
  'Refuses a Tournament format below the highest Pool round that exists, and several pool rounds beside a Swiss phase (0313).';

revoke execute on function public.format_fits_phases() from public, anon, authenticated;
grant execute on function public.format_fits_phases() to service_role;

drop trigger if exists format_fits_phases on public.tournaments;
create trigger format_fits_phases
  before update of format_json on public.tournaments
  for each row
  when (old.format_json is distinct from new.format_json)
  execute function public.format_fits_phases();

-- Prove it landed, from the catalog only (it also runs on production: no row is written). The phase
-- trigger once on `phases`, on its three columns; the format trigger once on `tournaments`, on
-- `format_json`; both functions VOLATILE, SECURITY INVOKER and closed to the web roles; the index
-- unique and partial.
do $$
declare
  v_attrs text[];
begin
  select array_agg(a.attname::text order by a.attname) into v_attrs
    from pg_trigger t
    join pg_attribute a on a.attrelid = t.tgrelid and a.attnum = any(t.tgattr)
   where t.tgrelid = 'public.phases'::regclass and t.tgname = 'phase_fits_entrant_kind'
     and not t.tgisinternal;
  if v_attrs is distinct from array['round', 'tournament_id', 'type'] then
    raise exception '0313: phase_fits_entrant_kind is not on phases.round, tournament_id and type (columns %)',
      v_attrs;
  end if;

  select array_agg(a.attname::text order by a.attname) into v_attrs
    from pg_trigger t
    join pg_attribute a on a.attrelid = t.tgrelid and a.attnum = any(t.tgattr)
   where t.tgrelid = 'public.tournaments'::regclass and t.tgname = 'format_fits_phases'
     and not t.tgisinternal;
  if v_attrs is distinct from array['format_json'] then
    raise exception '0313: format_fits_phases is not on tournaments.format_json (columns %)', v_attrs;
  end if;

  if (select count(*) from pg_proc p
       where p.pronamespace = 'public'::regnamespace
         and p.proname in ('phase_fits_entrant_kind', 'format_fits_phases')
         and p.provolatile = 'v'
         and not p.prosecdef
         and not has_function_privilege('anon', p.oid, 'execute')
         and not has_function_privilege('authenticated', p.oid, 'execute')) <> 2 then
    raise exception '0313: a trigger function is not VOLATILE, not SECURITY INVOKER, or open to a web role';
  end if;

  if not exists (select 1 from pg_index i
                  where i.indexrelid = 'public.phases_one_pool_phase_per_round'::regclass
                    and i.indisunique and i.indpred is not null) then
    raise exception '0313: phases_one_pool_phase_per_round is not a unique partial index';
  end if;
end
$$;

notify pgrst, 'reload schema';
