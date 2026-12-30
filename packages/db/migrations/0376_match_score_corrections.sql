-- 0376: a score correction is its own entry of the Match (rulings 2054 and 2057).
--
-- The head referee comes to the table: "there is a mistake, credit red 2 points". The pad's only way
-- was red's "+2", a hit nobody landed. A correction adds or takes points on one side of the Match,
-- beside its Exchanges and cards, and the score is worked out from all three (hard rule 1).
--
-- WHY NOT A KIND OF EXCHANGE. The statistics add up the deltas of every row of `exchanges`
-- (`fighter_exchange_stats`, 0361): a correction there would be points from hits, given and received.
--
-- WHAT CHANGES.
--   1. `match_score_corrections`, with the shape `match_protests` has now (0276, 0282, 0283): one
--      side exactly, a Registration or a team. It has no slot stamp: on a team bout the points go to
--      the team, never to the member on the piste. `points` is a whole number from -100 to 100, never
--      0. `sequence` comes from the pad's one counter of the Match. `round_number` is the round open
--      when it arrived, as a card's.
--   2. No free text, not even why one was voided, as its neighbours have: the table is read by the
--      public, and a reason would be about a person.
--   3. Read rule: the one of `match_protests`. Which account recorded it is not public: a policy
--      hides rows, never a field, so the grant names its columns (0205). No write rule and no write grant: only the API writes
--      it (0238, 0247). It calls no helper, so nothing is granted (0275).
--   4. Live updates: the old row on each change, and the publication.
--
-- WHAT DOES NOT CHANGE. No existing table, rule or function. A delete of the Match, the Tournament,
-- the Registration or the team takes its corrections by cascade, as it takes its protests; a staff
-- account's delete leaves them, with no account named. The colour swap (0294) writes nothing here: a
-- correction names its side by its key, not by its colour, so it follows it.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- One new table, RLS on, one read rule for anon on public bouts, no write for any web role. No new
-- function. anon reads the columns named below and no other: `select *` is refused whole (42501), and
-- a column added later is not public until a grant names it.

create table if not exists match_score_corrections (
  id               uuid primary key default gen_random_uuid(),
  client_uuid      uuid not null unique,
  match_id         uuid not null references matches (id) on delete cascade,
  tournament_id    uuid not null references tournaments (id) on delete cascade,
  registration_id  uuid references registrations (id) on delete cascade,
  team_id          uuid references teams (id) on delete cascade,
  points           smallint not null,
  sequence         integer not null,
  round_number     integer not null default 1,
  clock_time_ms    integer,
  occurred_at      timestamptz not null,
  recorded_at      timestamptz not null default now(),
  by_user_id       uuid,
  staff_account_id uuid references event_staff_accounts (id) on delete set null,
  voided           boolean not null default false,
  constraint match_score_corrections_one_side
    check (num_nonnulls(registration_id, team_id) = 1),
  constraint match_score_corrections_points
    check (points between -100 and 100 and points <> 0),
  unique (match_id, sequence)
);

create index if not exists match_score_corrections_match_idx
  on match_score_corrections (match_id, voided, sequence);
create index if not exists match_score_corrections_tournament_idx
  on match_score_corrections (tournament_id);
create index if not exists match_score_corrections_registration_idx
  on match_score_corrections (registration_id) where registration_id is not null;
create index if not exists match_score_corrections_team_id_idx
  on match_score_corrections (team_id) where team_id is not null;
create index if not exists match_score_corrections_staff_account_idx
  on match_score_corrections (staff_account_id);

alter table match_score_corrections enable row level security;

drop policy if exists "match_score_corrections_select" on match_score_corrections;
create policy "match_score_corrections_select" on match_score_corrections for select
  using (
    exists (
      select 1
      from matches m
      join phases p on p.id = m.phase_id
      join tournaments t on t.id = p.tournament_id
      join events e on e.id = t.event_id
      where m.id = match_score_corrections.match_id
        and e.status in ('published','running','completed')
        and t.status in ('published','running','completed')
    )
  );

revoke select on match_score_corrections from anon, authenticated;
grant select (id, client_uuid, match_id, tournament_id, registration_id, team_id, points, sequence,
  round_number, clock_time_ms, occurred_at, recorded_at, voided) on match_score_corrections to anon;

-- No `public.` prefix on the next two: the realtime gate reads the first word of the name
-- (`collectPublished`, scripts/check-realtime-bindings.mjs).
ALTER TABLE match_score_corrections REPLICA IDENTITY FULL;

do $$
begin
  if not exists (
    select 1 from pg_publication where pubname = 'supabase_realtime'
  ) then
    create publication supabase_realtime;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'match_score_corrections'
  ) then
    ALTER PUBLICATION supabase_realtime ADD TABLE match_score_corrections;
  end if;
end
$$;

comment on table match_score_corrections is
  'Points the head referee adds to or takes from one side of a Match. Part of its score, never a hit.';
