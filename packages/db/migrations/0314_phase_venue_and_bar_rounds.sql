-- 0314: each pool round has its own venue and its own time block (the Tournament wizard, S2 part 2,
-- "two or three pool rounds"; spec `docs/superpowers/specs/2026-12-13-pool-rounds-design.md`, "Venue
-- and time block per round"; decision 15).
--
-- Marie's round 1 is in Hall A on Saturday morning, round 2 in Hall B in the afternoon. Today a
-- Tournament has one Pools venue and its Pools bar takes every Pool bout of the Tournament.
--
-- WHAT CHANGES.
--   1. `tournament_phase_venues.round` (smallint, default 1): the pool round a Pools venue is for;
--      1 for a Swiss or a bracket venue (`tournament_phase_venues_round_known`). One venue per
--      Tournament, phase kind and round (`tournament_phase_venues_one_per_round`), in place of the
--      unique key of 0108 on (tournament_id, phase_kind), which Postgres named itself: it is found
--      in `pg_constraint` by its columns and dropped by that name, so a guessed name cannot leave
--      it in place.
--   2. `event_programme_blocks.competition_round` (smallint, default 1): the pool round a Pools bar
--      places; 1 for every other bar, a bar with no phase too
--      (`event_programme_blocks_round_known`). The programme reads it from the next slice on.
--
-- WHAT DOES NOT CHANGE. No data: every venue and every bar there is belongs to round 1, as an
-- archive made before this migration restores. No new table, function or trigger.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- One column on each of two tables whose RLS and rules are as they were: the web roles write
-- neither (0247), and what anon may read of them is unchanged. No new table, function or grant.

alter table public.tournament_phase_venues add column if not exists round smallint not null default 1;
alter table public.tournament_phase_venues drop constraint if exists tournament_phase_venues_round_known;
alter table public.tournament_phase_venues add constraint tournament_phase_venues_round_known check (
  round between 1 and 3 and (phase_kind = 'pool' or round = 1));

do $$
declare
  old_key text;
begin
  select con.conname into old_key
  from pg_constraint con
  where con.conrelid = 'public.tournament_phase_venues'::regclass
    and con.contype = 'u'
    and (
      select array_agg(att.attname::text order by att.attname::text)
      from unnest(con.conkey) as key(attnum)
      join pg_attribute att on att.attrelid = con.conrelid and att.attnum = key.attnum
    ) = array['phase_kind', 'tournament_id'];
  if old_key is not null then
    execute format('alter table public.tournament_phase_venues drop constraint %I', old_key);
  end if;
end
$$;

alter table public.tournament_phase_venues drop constraint if exists tournament_phase_venues_one_per_round;
alter table public.tournament_phase_venues add constraint tournament_phase_venues_one_per_round
  unique (tournament_id, phase_kind, round);

alter table public.event_programme_blocks
  add column if not exists competition_round smallint not null default 1;
alter table public.event_programme_blocks drop constraint if exists event_programme_blocks_round_known;
alter table public.event_programme_blocks add constraint event_programme_blocks_round_known check (
  competition_round between 1 and 3
  and (competition_phase is not distinct from 'pool' or competition_round = 1));

notify pgrst, 'reload schema';
