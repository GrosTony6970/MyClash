-- 0359: the organiser says who comes first among Fighters exactly level (operator, 2026-12-25 and
-- 2026-12-27).
--
-- THE NEED. The Pools are over. Léa and Marc are 8th and 9th, level on every tie-break, and the bracket
-- has 8 seats. The alphabet gave Léa the seat and told nobody. At the end of a Tournament with Pools only
-- it gave "Alice" the gold and 16 League points, and "Zoe" the silver and 13. The organiser is asked now.
--
-- WHAT CHANGES. One table, `level_picks`: one row per answer, never changed. The newest one that names
-- everybody level speaks (`packages/types/src/level-picks.ts`), so an answer given again is one row more,
-- and a corrected result that puts somebody else in the run leaves the old answer without effect.
--   - `kind`: `seats`, who takes the places left in the bracket; `places`, the final places.
--   - `groups`: the level sides, best group first, each `{registrationIds: [], teamIds: []}`: a Tournament
--     seats Fighters or teams, never both. One group of a `places` answer: they share the place.
-- Who answered is in the audit log (`tournament.level_picked`).
--
-- And one column, `tournaments.results_withheld`: the Tournament ended with Fighters level, so they were
-- not told "results published" yet. True until they are.
--
-- THE KEYS. The Tournament's key CASCADEs. The ids inside `groups` have no key: a Fighter who is no longer
-- in the field is in no run, so the id is read by nobody.
--
-- Security posture: RLS on with no rule, and no write grant: closed to the web roles (hard rule 4).

create table public.level_picks (
  id            uuid primary key default gen_random_uuid(),
  tournament_id uuid not null references public.tournaments (id) on delete cascade,
  kind          text not null check (kind in ('seats', 'places')),
  groups        jsonb not null check (jsonb_typeof(groups) = 'array'),
  picked_at     timestamptz not null default now()
);

comment on table public.level_picks is
  'What the organiser answered about sides exactly level: who takes a bracket seat, or a final place (0359).';

create index level_picks_tournament_idx on public.level_picks (tournament_id, picked_at desc);

alter table public.tournaments add column results_withheld boolean not null default false;

comment on column public.tournaments.results_withheld is
  'The Tournament ended with entrants exactly level: its Fighters are told the results after the last answer (0359).';

alter table public.level_picks enable row level security;
revoke insert, update, delete on table public.level_picks from anon, authenticated, public;
