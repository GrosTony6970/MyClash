-- 0296: who is on the piste for each team of a Match (team Tournaments, slice 2a; rulings 1178-1199).
--
-- A team of a team Tournament has named members (0291). During a Match one member of each team is
-- on the piste, at a number (docs/HIERARCHY.md, "Line-up"). The scoring pad records each change:
-- "Who starts?" is turn 1 of a team in the Match, each later change is the next turn.
--
-- WHAT CHANGES.
--   1. `match_lineups`: one row per change of who is on, per team of the Match.
--        `client_uuid` is the pad's id of the tap: a resend finds the saved row. `turn` counts the
--        changes of one team in one Match. `position` is the number on the piste; `team_slot_id` is
--        the member's row, or null for a number with no named member (rulings 1179, 1180).
--        `occurred_at` is the tap, as the server places it; a correction can hold the time of the
--        tap it replaced. `recorded_at` is the VERSION of the row: it moves forward on every
--        overwrite, so a reader that holds two copies of one row id can tell the newer one.
--        `by_user_id` keeps no key, as on `match_protests` (0276): it names an account or, for a
--        PIN session, nobody. A reset voids rows, it does not delete them.
--      THE SIDE IS KEYED BY TEAM, not by colour: the colour swap (0294) moves the teams of a Match,
--      and a line-up follows its team, as a card and a protest do.
--      There is no `tournament_id` column: the read rule reaches the Tournament through the Match.
--   2. `match_lineups_turn_key`: one live row per turn of a team in a Match. Partial on `not
--      voided`, so a reset Match starts again at turn 1. `match_lineups_match_idx` serves the read
--      of every row, the voided ones too, and the delete of a Match; the partial key cannot.
--   3. Read rule: the readers of `match_protests` (0276), reached through the Match. It calls no
--      helper (0275: none to grant). No write rule and no write grant: only the API writes it
--      (0247: a new table starts closed to web writes).
--   4. Live updates, as 0276 did for protests: the old row on each change, and the publication.
--   5. `record_match_lineup(…)`: the one write, "the later tap wins, or the correction".
--
-- THE KEYS. `team_slot_id` is checked at commit (0237): its row and its Slot both die by cascade
-- from one Tournament; the cascade probe lists it. `team_id` CASCADES, as on a card and a protest
-- (0282). A bracket re-fill can move a team out of a Match that holds its voided row; no Match
-- names the team then, and a refused delete would ask the organiser to remove the team from a
-- Match it is not in. A team that IS a side of a Match is still refused by the keys of `matches`,
-- so the cascade takes only rows of Matches the team left.
--
-- THE WRITE. `record_match_lineup` first reads the Match's two teams FOR SHARE, then refuses:
--     match_not_found:    (P0001) the Match is gone                           {"matchId"}
--     lineup_not_a_side:  (23514) the team is neither side of the Match       {"matchId", "teamId"}
--   A side may be empty, so each is compared with `is distinct from`. It then inserts the turn, or
--   overwrites the stored row of the turn when the stored tap is EARLIER, or is the tap this one
--   corrects (`p_rewrites`, the pad's id of its own earlier tap; null for none). A tie keeps the
--   stored row. The overwrite keeps the LATER of the two times, so the turn's time never goes back:
--   a replay of the corrected tap placed no later than that time loses, or ties. It always answers
--   one row, the live row of the turn: a tap that loses still locks the stored row (ON CONFLICT DO
--   UPDATE locks it whatever its WHERE says), so a reset's void waits for this call, and a tap that
--   waited on a void inserts its turn again.
--
-- THE RACES.
--   Two pads write one turn at once: the second waits on the first in `on conflict`, then the later
--   tap is the one stored. One statement, so nothing runs between the read and the write.
--   A slow request of the same tablet: Anna is tapped at 0.0 s and her request takes 4 s, so she is
--   placed at 4.0. The tap that corrects her to Ben, at 3.0 s, is sent after it and is quick: placed
--   at 3.1, the times alone would keep Anna. Ben's tap names hers, so it overwrites, and the turn
--   stays at 4.0. Another tablet's tap between them: the stored row is not the one Ben's tap names,
--   and the times decide.
--   What is left: a tap's time is the server's estimate (its age, off the server's clock when the
--   request arrives). Taps of two DIFFERENT tablets still differ by their requests' delays. So does
--   a tap that arrives after the tap that corrects it: placed later, by its own delay, it wins. The
--   pad sends no correction before the corrected tap is answered (slice 2b), so it never sends a
--   corrected tap again.
--   An overwrite that STARTED first: pad B's request begins, pad A inserts the turn and commits, B
--   waits and overwrites. `now()` is B's begin, older than A's row. So the overwrite takes
--   `clock_timestamp()`, the time of the statement, and never less than the stored time plus 1 ms,
--   whatever the clocks did. 1 ms and not less: the pad reads times to the millisecond.
--   A re-fill of the Match at once: its UPDATE of `matches` takes FOR NO KEY UPDATE, which
--   conflicts with FOR SHARE, so one waits for the other in either order. The line-up's own key on
--   `match_id` takes FOR KEY SHARE only, which does not. The order is the Match, then its line-ups,
--   on both sides: no deadlock. Under READ COMMITTED (the API and PostgREST use it) a read that
--   waited reads the Match as the re-fill committed it.
--   A team deleted at once: the insert's own key on `teams` is the judge (23503).
--
-- WHAT DOES NOT CHANGE. No existing table, column, rule or function. The score: no ruleset reads a
-- line-up. The Match timeline (`match_events`): a line-up is not on it, because the repair of a
-- lost Start reads its last row.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- One new table, RLS on, one read rule for anon on public Matches, no write for any web role. One
-- new function, as 0291: SECURITY INVOKER, search_path pinned, and all three grant statements. The
-- API calls it only through the service-role client. The Supabase image grants EXECUTE to anon and
-- authenticated BY NAME on every new function (0184), so they are revoked by name.

create table if not exists match_lineups (
  id               uuid primary key default gen_random_uuid(),
  client_uuid      uuid not null unique,
  match_id         uuid not null references matches (id) on delete cascade,
  team_id          uuid not null references teams (id) on delete cascade,
  turn             integer not null check (turn >= 1),
  position         integer not null check (position between 1 and 10),
  team_slot_id     uuid references team_slots (id) deferrable initially deferred,
  occurred_at      timestamptz not null,
  recorded_at      timestamptz not null default now(),
  by_user_id       uuid,
  staff_account_id uuid references event_staff_accounts (id) on delete set null,
  voided           boolean not null default false,
  voided_reason    text
);

create unique index if not exists match_lineups_turn_key
  on match_lineups (match_id, team_id, turn) where not voided;
create index if not exists match_lineups_match_idx
  on match_lineups (match_id);
create index if not exists match_lineups_team_id_idx
  on match_lineups (team_id);
create index if not exists match_lineups_team_slot_id_idx
  on match_lineups (team_slot_id) where team_slot_id is not null;
create index if not exists match_lineups_staff_account_idx
  on match_lineups (staff_account_id);

alter table match_lineups enable row level security;

drop policy if exists "match_lineups_select" on match_lineups;
create policy "match_lineups_select" on match_lineups for select
  using (
    exists (
      select 1
      from matches m
      join phases p on p.id = m.phase_id
      join tournaments t on t.id = p.tournament_id
      join events e on e.id = t.event_id
      where m.id = match_lineups.match_id
        and e.status in ('published','running','completed')
        and t.status in ('published','running','completed')
    )
  );

-- No `public.` prefix on the next two: the realtime gate reads the first word of the name
-- (`collectPublished`, scripts/check-realtime-bindings.mjs).
ALTER TABLE match_lineups REPLICA IDENTITY FULL;

do $$
begin
  if not exists (
    select 1 from pg_publication where pubname = 'supabase_realtime'
  ) then
    create publication supabase_realtime;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'match_lineups'
  ) then
    ALTER PUBLICATION supabase_realtime ADD TABLE match_lineups;
  end if;
end
$$;

create or replace function public.record_match_lineup(
  p_client_uuid      uuid,
  p_match_id         uuid,
  p_team_id          uuid,
  p_turn             integer,
  p_position         integer,
  p_team_slot_id     uuid,
  p_occurred_at      timestamptz,
  p_by_user_id       uuid,
  p_staff_account_id uuid,
  p_rewrites         uuid
)
returns setof public.match_lineups
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_red  uuid;
  v_blue uuid;
begin
  -- FOR SHARE: a re-fill of the Match's teams waits for this write, or this read for it (THE RACES).
  select m.red_team_id, m.blue_team_id
    into v_red, v_blue
    from public.matches m
   where m.id = p_match_id
     for share;
  if not found then
    raise exception using errcode = 'P0001',
      message = 'match_not_found: the bout no longer exists',
      detail = jsonb_build_object('matchId', p_match_id)::text;
  end if;

  if p_team_id is distinct from v_red and p_team_id is distinct from v_blue then
    raise exception using errcode = '23514',
      message = 'lineup_not_a_side: the team is not a side of the bout',
      detail = jsonb_build_object('matchId', p_match_id, 'teamId', p_team_id)::text;
  end if;

  insert into public.match_lineups as stored (
    client_uuid, match_id, team_id, turn, position, team_slot_id, occurred_at, by_user_id,
    staff_account_id
  )
  values (
    p_client_uuid, p_match_id, p_team_id, p_turn, p_position, p_team_slot_id, p_occurred_at,
    p_by_user_id, p_staff_account_id
  )
  on conflict (match_id, team_id, turn) where not voided do update
     set client_uuid      = excluded.client_uuid,
         position         = excluded.position,
         team_slot_id     = excluded.team_slot_id,
         occurred_at      = greatest(stored.occurred_at, excluded.occurred_at),
         by_user_id       = excluded.by_user_id,
         staff_account_id = excluded.staff_account_id,
         recorded_at      = greatest(clock_timestamp(), stored.recorded_at + interval '1 millisecond')
   where stored.occurred_at < excluded.occurred_at
      or stored.client_uuid = p_rewrites;

  return query
    select l.*
      from public.match_lineups l
     where l.match_id = p_match_id
       and l.team_id = p_team_id
       and l.turn = p_turn
       and not l.voided;
end;
$$;

comment on function public.record_match_lineup(uuid, uuid, uuid, integer, integer, uuid, timestamptz, uuid, uuid, uuid) is
  'Records who is on the piste for a team''s turn: the later tap wins, or the tap that corrects it; answers the stored row (0296).';

revoke all on function public.record_match_lineup(uuid, uuid, uuid, integer, integer, uuid, timestamptz, uuid, uuid, uuid)
  from public;

-- Named explicitly: the image grants EXECUTE to these two by name, and a role-specific grant
-- survives a revoke aimed at PUBLIC (see 0184).
revoke execute on function public.record_match_lineup(uuid, uuid, uuid, integer, integer, uuid, timestamptz, uuid, uuid, uuid)
  from anon, authenticated;

grant execute on function public.record_match_lineup(uuid, uuid, uuid, integer, integer, uuid, timestamptz, uuid, uuid, uuid)
  to service_role;

-- Prove it landed, from the catalog only (it also runs on production: no row is written). Every
-- check and key and every index by its exact text; RLS on with the one read rule; the publication
-- and the replica identity; the function's posture, once.
do $$
declare
  wrong text;
begin
  select string_agg(r.name || ' is ' || coalesce(
           (select pg_get_constraintdef(c.oid) from pg_constraint c
             where c.conrelid = 'public.match_lineups'::regclass and c.conname = r.name),
           'missing'), '; ') into wrong
    from (values
      ('match_lineups_client_uuid_key', 'UNIQUE (client_uuid)'),
      ('match_lineups_turn_check', 'CHECK ((turn >= 1))'),
      ('match_lineups_position_check', 'CHECK ((("position" >= 1) AND ("position" <= 10)))'),
      ('match_lineups_match_id_fkey',
       'FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE'),
      ('match_lineups_team_id_fkey',
       'FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE'),
      ('match_lineups_team_slot_id_fkey',
       'FOREIGN KEY (team_slot_id) REFERENCES team_slots(id) DEFERRABLE INITIALLY DEFERRED'),
      ('match_lineups_staff_account_id_fkey',
       'FOREIGN KEY (staff_account_id) REFERENCES event_staff_accounts(id) ON DELETE SET NULL')
    ) as r(name, def)
   where (select pg_get_constraintdef(c.oid) from pg_constraint c
           where c.conrelid = 'public.match_lineups'::regclass and c.conname = r.name)
         is distinct from r.def;
  if wrong is not null then
    raise exception '0296: a constraint of match_lineups is not as written: %', wrong;
  end if;

  -- The index text is built, not written: `db:review` would read a quoted one as a statement.
  select string_agg(r.name || ' is ' || coalesce(
           pg_get_indexdef(to_regclass('public.' || r.name)), 'missing'), '; ') into wrong
    from (values
      ('match_lineups_turn_key', 'UNIQUE INDEX', '(match_id, team_id, turn) WHERE (NOT voided)'),
      ('match_lineups_match_idx', 'INDEX', '(match_id)'),
      ('match_lineups_team_id_idx', 'INDEX', '(team_id)'),
      ('match_lineups_team_slot_id_idx', 'INDEX',
       '(team_slot_id) WHERE (team_slot_id IS NOT NULL)'),
      ('match_lineups_staff_account_idx', 'INDEX', '(staff_account_id)')
    ) as r(name, kind, def)
   where pg_get_indexdef(to_regclass('public.' || r.name)) is distinct from
         'CREATE ' || r.kind || ' ' || r.name || ' ON public.match_lineups USING btree ' || r.def;
  if wrong is not null then
    raise exception '0296: an index of match_lineups is not as written: %', wrong;
  end if;

  if not exists (select 1 from pg_class c
                  where c.oid = 'public.match_lineups'::regclass
                    and c.relrowsecurity
                    and c.relreplident = 'f')
     or (select array_agg(p.polcmd::text) from pg_policy p
          where p.polrelid = 'public.match_lineups'::regclass) is distinct from array['r'] then
    raise exception '0296: match_lineups has no RLS, not one read rule, or not its old row on each change';
  end if;
  if not exists (select 1 from pg_publication_tables
                  where pubname = 'supabase_realtime' and schemaname = 'public'
                    and tablename = 'match_lineups') then
    raise exception '0296: match_lineups is not in the supabase_realtime publication';
  end if;

  if not exists (select 1 from pg_proc p
                  where p.oid = 'public.record_match_lineup(uuid, uuid, uuid, integer, integer, uuid, timestamptz, uuid, uuid, uuid)'::regprocedure
                    and p.provolatile = 'v'
                    and not p.prosecdef
                    and p.proconfig = array['search_path=public, pg_catalog']
                    and not has_function_privilege('anon', p.oid, 'execute')
                    and not has_function_privilege('authenticated', p.oid, 'execute')
                    and has_function_privilege('service_role', p.oid, 'execute')) then
    raise exception '0296: record_match_lineup is not VOLATILE, not SECURITY INVOKER, has no pinned search_path, or is open to a web role';
  end if;
  if (select count(*) from pg_proc p
       where p.pronamespace = 'public'::regnamespace and p.proname = 'record_match_lineup') <> 1 then
    raise exception '0296: record_match_lineup has more than one signature';
  end if;
end
$$;

notify pgrst, 'reload schema';
