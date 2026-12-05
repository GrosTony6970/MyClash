-- 0301: a team Match's declared orders, the skip mark and the blind line-up switch (team
-- Tournaments, slice 5 "blind line-up"; rulings 1252-1257, 1306).
--
-- Lyon (Anna 1, Ben 2, Chloé 3; Reserve Dan) meets Paris. With the Tournament's "Blind line-up" on,
-- the official enters Lyon's Order at the Start (Chloé, Anna, Dan as number 2), the tablet hides
-- it, then Paris's; the tablet then sends the pair, the two Orders, in one request. The server's
-- commit is the reveal (ruling 1252): the TV and the public bout page show the pair from then on.
-- An Order is the sequence in which a Team's numbers come on (docs/HIERARCHY.md); a place is a
-- position in it, a number stays the Slot number: Lyon's place 1 is number 3, Chloé.
--
-- WHAT CHANGES.
--   1. `tournaments.blind_line_up`, the switch, off by default. A Tournament column, not a setting
--      of `ruleset_config`: it changes no score, so it moves no fingerprint of the rules and locks
--      no rule. The API refuses it on an individual Tournament (slice 5, T3).
--   2. `matches.orders_skipped_at`: the official started the bout without orders (ruling 1257). The
--      organiser's bout page shows it. Set once, never cleared: a reset leaves it (the reset's
--      columns do not name it), and so does a pair that lands later.
--   3. `match_orders`: one row per place of a team's Order in a Match.
--        `client_uuid` is the pad's id of the PAIR, on every row of it: not unique, a pair has up
--        to twenty rows. A resend finds the stored pair by it. `place` is the position in the
--        Order (1 comes on first); `position` is the number that comes on there; `team_slot_id`
--        is the member's row that fights as that number, or null for a number with no named
--        member. `recorded_at` is the server's time: nothing compares the tap times of two
--        tablets, the first pair the server receives counts (ruling 1255). `by_user_id` keeps no
--        key, as on `match_lineups` (0296). "Enter again" and a re-fill void rows, never delete
--        them.
--      THE SIDE IS KEYED BY TEAM, not by colour, as a line-up: the colour swap (0294) moves the
--      teams of a Match, and an Order follows its team.
--   4. `match_orders_place_key` and `match_orders_position_key`: one live row per place and one
--      per number of a team in a Match. Partial on `not voided`, so a voided pair leaves room for
--      the next one.
--   5. Read rule: the readers of `match_lineups` (0296), reached through the Match. It calls no
--      helper. No write rule and no write grant: only the API writes it. A pair is public once it
--      is on the server; the half order never leaves the tablet.
--   6. Live updates, as 0296: the old row on each change, and the publication.
--   7. `record_match_orders(…)`: the one write, a pair in one call, or the skip mark.
--   8. `team_slot_is_referenced` asks a sixth key, `match_orders_team_slot_id_fkey`: a roster save
--      keeps (retires) a row an Order names, as it keeps one a line-up names (0298).
--   9. `matches_refill_voids_lineups()` also voids the bout's live Orders, `voided_reason =
--      'refill'` (ruling 1199): a pair of a team that left the bout is no pair of the bout. Its
--      trigger and the trigger's WHEN are not touched (0300).
--
-- THE KEYS. As 0296: `team_slot_id` is checked at commit (0237), `team_id` and `match_id` CASCADE,
-- `staff_account_id` is SET NULL. The cascade probe lists the slot key with the other deferred ones.
--
-- THE WRITE. `record_match_orders` reads the bout's two teams, `started_at` and `status` first, FOR
-- SHARE, or FOR NO KEY UPDATE for a skip (it writes the bout row: a skip that took FOR SHARE, then
-- the row lock of its UPDATE, would deadlock with a second skip). Then:
--     match_not_found:          (P0001) the bout is gone                         {"matchId"}
--     orders_not_a_side:        (23514) the bout has not two teams               {"matchId"}
--   A skip writes the mark when none is set, whatever the bout's status (a skip that lands after
--   the End still says how the bout started), and answers the live pair, if any. A pair:
--     - its own pair: a live row of this bout with this `client_uuid` answers the live pair, and
--       nothing is written. A resend whose first send committed while the API read is answered,
--       never taken for another tablet's pair;
--     orders_not_a_side:        (23514) the teams sent are not the bout's two     {"matchId", "teamId"}
--     orders_incomplete:        (23514) a team's places are not 1 to its size, its numbers not
--                               each number once, a member row twice, or a member row that is
--                               not a row of that team holding that number, nor a Reserve row
--                               of that team (a retired row passes the same test, ruling 1277)
--                                                                                {"matchId", "teamId"}
--     - a live pair exists: `p_replaces` names it and the bout has not started → it is voided,
--       `voided_reason = 'entered_again'` (ruling 1253), and the new pair is inserted;
--     orders_bout_started:      (P0001) `p_replaces` names it, the bout started  {"matchId"}
--     orders_already_declared:  (P0001) otherwise (ruling 1255)                  {"matchId"}
--   "Started" is `started_at is not null or status <> 'scheduled'`: a bout ended by a forfeit or a
--   typed result has no Start and is not open to "Enter again". It is the bout as it is now: a
--   reset writes `status = 'scheduled'` and `started_at = null`, and a reset bout takes a
--   `replaces` again (ruling 1306). A pair with no live pair to replace is inserted whatever the
--   bout's state: a pair entered offline before the Start and received after it is shown. Every
--   read and void by `client_uuid` also filters `match_id`: an archive copy of a bout never shares
--   a void with its source. It answers the rows it inserted, red's team first, by place.
--
-- THE RACES.
--   Two pairs at once: both read the bout FOR SHARE; the second insert meets the first's partial
--   key, waits for its commit and fails 23505. The first commit wins (ruling 1255); the API reads
--   by `client_uuid` and answers a resend of the same pair.
--   Two "Enter again" of one pair at once: the second waits on the first's row lock of the void,
--   finds the rows voided (READ COMMITTED), voids nothing, then meets 23505 on the first's new
--   pair. The first wins.
--   Two skips at once: FOR NO KEY UPDATE makes the second wait; its UPDATE then finds the mark set
--   and writes nothing. A skip and a pair at once: FOR NO KEY UPDATE and FOR SHARE conflict, so one
--   waits for the other; both are stored.
--   "Enter again" against the Start: the Start's update of the bout waits for the FOR SHARE, or the
--   read for it. Whichever commits first decides.
--   A re-fill against a pair: as 0300, FOR SHARE against the re-fill's FOR NO KEY UPDATE, in either
--   order. A pair that waited reads the new teams and is refused `orders_not_a_side`; a re-fill
--   that waited voids the new pair.
--   A roster save or a force delete against a pair: the slot key is checked at commit; a save that
--   retires the row waits on it (0298) once `team_slot_is_referenced` knows the sixth key.
--
-- WHAT DOES NOT CHANGE. No existing rule, grant or column. `match_lineups` is the truth of who was
-- on; an Order only changes who is proposed. The score: no ruleset reads an Order. A reset voids
-- hits, cards, protests and line-ups, not the Orders (ruling 1306). The Match timeline
-- (`match_events`): no Order is on it. The trigger of 0300 and its WHEN.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- One new table, RLS on, one read rule for anon on public Matches, no write for any web role. One
-- new function, as 0296: SECURITY INVOKER, search_path pinned, and all three grant statements. The
-- API calls it only through the service-role client. The Supabase image grants EXECUTE to anon and
-- authenticated BY NAME on every new function (0184), so they are revoked by name. The two
-- re-created functions keep their grants (CREATE OR REPLACE keeps them); the DO block reads them.

alter table public.tournaments
  add column if not exists blind_line_up boolean not null default false;

alter table public.matches
  add column if not exists orders_skipped_at timestamptz;

create table if not exists match_orders (
  id               uuid primary key default gen_random_uuid(),
  client_uuid      uuid not null,
  match_id         uuid not null references matches (id) on delete cascade,
  team_id          uuid not null references teams (id) on delete cascade,
  place            integer not null check (place between 1 and 10),
  position         integer not null check (position between 1 and 10),
  team_slot_id     uuid references team_slots (id) deferrable initially deferred,
  recorded_at      timestamptz not null default now(),
  by_user_id       uuid,
  staff_account_id uuid references event_staff_accounts (id) on delete set null,
  voided           boolean not null default false,
  voided_reason    text
);

create unique index if not exists match_orders_place_key
  on match_orders (match_id, team_id, place) where not voided;
create unique index if not exists match_orders_position_key
  on match_orders (match_id, team_id, position) where not voided;
create index if not exists match_orders_match_idx
  on match_orders (match_id);
create index if not exists match_orders_client_uuid_idx
  on match_orders (client_uuid);
create index if not exists match_orders_team_id_idx
  on match_orders (team_id);
create index if not exists match_orders_team_slot_id_idx
  on match_orders (team_slot_id) where team_slot_id is not null;
create index if not exists match_orders_staff_account_idx
  on match_orders (staff_account_id);

alter table match_orders enable row level security;

drop policy if exists "match_orders_select" on match_orders;
create policy "match_orders_select" on match_orders for select
  using (
    exists (
      select 1
      from matches m
      join phases p on p.id = m.phase_id
      join tournaments t on t.id = p.tournament_id
      join events e on e.id = t.event_id
      where m.id = match_orders.match_id
        and e.status in ('published','running','completed')
        and t.status in ('published','running','completed')
    )
  );

-- No `public.` prefix on the next two: the realtime gate reads the first word of the name
-- (`collectPublished`, scripts/check-realtime-bindings.mjs).
ALTER TABLE match_orders REPLICA IDENTITY FULL;

do $$
begin
  if not exists (
    select 1 from pg_publication where pubname = 'supabase_realtime'
  ) then
    create publication supabase_realtime;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'match_orders'
  ) then
    ALTER PUBLICATION supabase_realtime ADD TABLE match_orders;
  end if;
end
$$;

create or replace function public.record_match_orders(
  p_client_uuid      uuid,
  p_match_id         uuid,
  p_orders           jsonb,
  p_replaces         uuid,
  p_skip             boolean,
  p_by_user_id       uuid,
  p_staff_account_id uuid
)
returns setof public.match_orders
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_red     uuid;
  v_blue    uuid;
  v_started boolean;
  v_live    uuid;
  v_team    uuid;
begin
  -- A skip writes the bout row: FOR NO KEY UPDATE from the start (THE RACES). A pair only reads it.
  if p_skip then
    select m.red_team_id, m.blue_team_id, m.started_at is not null or m.status <> 'scheduled'
      into v_red, v_blue, v_started
      from public.matches m
     where m.id = p_match_id
       for no key update;
  else
    select m.red_team_id, m.blue_team_id, m.started_at is not null or m.status <> 'scheduled'
      into v_red, v_blue, v_started
      from public.matches m
     where m.id = p_match_id
       for share;
  end if;
  if not found then
    raise exception using errcode = 'P0001',
      message = 'match_not_found: the bout no longer exists',
      detail = jsonb_build_object('matchId', p_match_id)::text;
  end if;
  if v_red is null or v_blue is null then
    raise exception using errcode = '23514',
      message = 'orders_not_a_side: the bout has not two teams',
      detail = jsonb_build_object('matchId', p_match_id)::text;
  end if;

  if p_skip then
    -- Once: a second skip writes nothing, so the bout's updated_at does not move either.
    update public.matches
       set orders_skipped_at = now()
     where id = p_match_id
       and orders_skipped_at is null;
    return query
      select o.* from public.match_orders o
       where o.match_id = p_match_id and not o.voided
       order by o.team_id = v_red desc, o.place;
    return;
  end if;

  -- Its own pair, stored by an earlier send of this request: answered, nothing written.
  if exists (select 1 from public.match_orders o
              where o.match_id = p_match_id and o.client_uuid = p_client_uuid and not o.voided) then
    return query
      select o.* from public.match_orders o
       where o.match_id = p_match_id and not o.voided
       order by o.team_id = v_red desc, o.place;
    return;
  end if;

  select s.team_id into v_team
    from (select (t.value ->> 'teamId')::uuid as team_id
            from jsonb_array_elements(
                   case when jsonb_typeof(p_orders) = 'array' then p_orders else '[]'::jsonb end) t
         ) s
   where s.team_id is distinct from v_red and s.team_id is distinct from v_blue
   limit 1;
  if found or (select count(distinct (t.value ->> 'teamId')::uuid) <> 2 or count(*) <> 2
                 from jsonb_array_elements(
                        case when jsonb_typeof(p_orders) = 'array' then p_orders else '[]'::jsonb end) t) then
    raise exception using errcode = '23514',
      message = 'orders_not_a_side: the teams sent are not the two teams of the bout',
      detail = jsonb_build_object('matchId', p_match_id, 'teamId', v_team)::text;
  end if;

  -- The sizes under the teams' lock: a resize waits for this write, or this read for it.
  perform 1 from public.teams tm where tm.id in (v_red, v_blue) order by tm.id for share;

  with sent as (
    select (t.value ->> 'teamId')::uuid as team_id,
           p.ordinality::integer as place,
           (p.value ->> 'position')::integer as position,
           (p.value ->> 'teamSlotId')::uuid as team_slot_id
      from jsonb_array_elements(p_orders) t
      cross join lateral jsonb_array_elements(t.value -> 'places') with ordinality p
  ),
  named as (
    select s.id, s.team_id, s.position
      from public.team_slots s
     where s.id in (select sent.team_slot_id from sent)
  )
  select tm.id into v_team
    from public.teams tm
   where tm.id in (v_red, v_blue)
     and (
       -- Places 1 to the team's size, and each number of the team once.
       (select count(*) from sent where sent.team_id = tm.id) <> tm.size
       or (select count(distinct sent.position) from sent
            where sent.team_id = tm.id and sent.position between 1 and tm.size) <> tm.size
       -- A member row once.
       or (select count(sent.team_slot_id) - count(distinct sent.team_slot_id) from sent
            where sent.team_id = tm.id) <> 0
       -- A row of the team that holds that number, or a Reserve row of the team; retired or not.
       or exists (select 1 from sent
                    left join named on named.id = sent.team_slot_id
                   where sent.team_id = tm.id
                     and sent.team_slot_id is not null
                     and (named.id is null
                          or named.team_id <> tm.id
                          or (named.position is not null and named.position <> sent.position)))
     )
   order by tm.id = v_red desc
   limit 1;
  if found then
    raise exception using errcode = '23514',
      message = 'orders_incomplete: a team''s order is not each of its numbers once, by its own members',
      detail = jsonb_build_object('matchId', p_match_id, 'teamId', v_team)::text;
  end if;

  select o.client_uuid into v_live
    from public.match_orders o
   where o.match_id = p_match_id and not o.voided
   limit 1;
  if found then
    if p_replaces is distinct from v_live then
      raise exception using errcode = 'P0001',
        message = 'orders_already_declared: the orders of this bout are already declared',
        detail = jsonb_build_object('matchId', p_match_id)::text;
    end if;
    if v_started then
      raise exception using errcode = 'P0001',
        message = 'orders_bout_started: the bout has started; its orders stay',
        detail = jsonb_build_object('matchId', p_match_id)::text;
    end if;
    update public.match_orders o
       set voided = true,
           voided_reason = 'entered_again'
     where o.match_id = p_match_id
       and o.client_uuid = p_replaces
       and not o.voided;
  end if;

  insert into public.match_orders (
    client_uuid, match_id, team_id, place, position, team_slot_id, by_user_id, staff_account_id
  )
  select p_client_uuid, p_match_id, (t.value ->> 'teamId')::uuid, p.ordinality::integer,
         (p.value ->> 'position')::integer, (p.value ->> 'teamSlotId')::uuid, p_by_user_id,
         p_staff_account_id
    from jsonb_array_elements(p_orders) t
    cross join lateral jsonb_array_elements(t.value -> 'places') with ordinality p;

  return query
    select o.* from public.match_orders o
     where o.match_id = p_match_id and o.client_uuid = p_client_uuid and not o.voided
     order by o.team_id = v_red desc, o.place;
end;
$$;

comment on function public.record_match_orders(uuid, uuid, jsonb, uuid, boolean, uuid, uuid) is
  'Records the two declared Orders of a team bout in one call, or the skip mark; answers the live pair (0301).';

revoke all on function public.record_match_orders(uuid, uuid, jsonb, uuid, boolean, uuid, uuid)
  from public;

-- Named explicitly: the image grants EXECUTE to these two by name, and a role-specific grant
-- survives a revoke aimed at PUBLIC (see 0184).
revoke execute on function public.record_match_orders(uuid, uuid, jsonb, uuid, boolean, uuid, uuid)
  from anon, authenticated;

grant execute on function public.record_match_orders(uuid, uuid, jsonb, uuid, boolean, uuid, uuid)
  to service_role;

-- STABLE: in an UPDATE it reads the snapshot of that statement, as its own WHERE does (0298).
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
      or exists (select 1 from public.match_orders o where o.team_slot_id = p_slot_id)
      or exists (select 1 from public.match_penalties c where c.team_slot_id = p_slot_id)
      or exists (select 1 from public.match_protests r where r.team_slot_id = p_slot_id);
$$;

comment on function public.team_slot_is_referenced(uuid) is
  'Does a hit, a card, a protest, a line-up or a declared order name this row of a team (0298, 0301)?';

create or replace function public.matches_refill_voids_lineups()
returns trigger
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
begin
  update public.match_lineups l
     set voided = true,
         voided_reason = 'refill'
   where l.match_id = new.id
     and not l.voided;

  -- The declared Orders of the bout too (0301): a pair of a team that left is no pair of the bout.
  update public.match_orders o
     set voided = true,
         voided_reason = 'refill'
   where o.match_id = new.id
     and not o.voided;

  -- Only a voided hit: one that counts keeps its stamp (see 0300's header for why none is here).
  update public.exchanges e
     set red_team_slot_id = null,
         blue_team_slot_id = null
   where e.match_id = new.id
     and e.voided
     and (e.red_team_slot_id is not null or e.blue_team_slot_id is not null);

  return null;
end;
$$;

comment on function public.matches_refill_voids_lineups() is
  'A bout whose pair of teams changes voids its line-ups and its declared Orders, and empties the stamps of its voided hits (0300, 0301, ruling 1199).';

-- Prove it landed, from the catalog only (it also runs on production: no row is written). Every
-- check and key and every index by its exact text; RLS on with the one read rule; the publication
-- and the replica identity; the function's posture, once; the keys on `team_slots`, the six
-- `team_slot_is_referenced` asks; the two re-created functions' posture; the two new columns.
do $$
declare
  wrong text;
begin
  select string_agg(r.name || ' is ' || coalesce(
           (select pg_get_constraintdef(c.oid) from pg_constraint c
             where c.conrelid = 'public.match_orders'::regclass and c.conname = r.name),
           'missing'), '; ') into wrong
    from (values
      ('match_orders_pkey', 'PRIMARY KEY (id)'),
      ('match_orders_place_check', 'CHECK (((place >= 1) AND (place <= 10)))'),
      ('match_orders_position_check', 'CHECK ((("position" >= 1) AND ("position" <= 10)))'),
      ('match_orders_match_id_fkey',
       'FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE'),
      ('match_orders_team_id_fkey',
       'FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE'),
      ('match_orders_team_slot_id_fkey',
       'FOREIGN KEY (team_slot_id) REFERENCES team_slots(id) DEFERRABLE INITIALLY DEFERRED'),
      ('match_orders_staff_account_id_fkey',
       'FOREIGN KEY (staff_account_id) REFERENCES event_staff_accounts(id) ON DELETE SET NULL')
    ) as r(name, def)
   where (select pg_get_constraintdef(c.oid) from pg_constraint c
           where c.conrelid = 'public.match_orders'::regclass and c.conname = r.name)
         is distinct from r.def;
  if wrong is not null then
    raise exception '0301: a constraint of match_orders is not as written: %', wrong;
  end if;
  -- A NOT NULL is a constraint row of its own from Postgres 18 (contype 'n'): not counted.
  if (select count(*) from pg_constraint c
       where c.conrelid = 'public.match_orders'::regclass and c.contype <> 'n') <> 7 then
    raise exception '0301: match_orders has a constraint 0301 did not write (client_uuid is no key)';
  end if;

  -- The index text is built, not written: `db:review` would read a quoted one as a statement.
  select string_agg(r.name || ' is ' || coalesce(
           pg_get_indexdef(to_regclass('public.' || r.name)), 'missing'), '; ') into wrong
    from (values
      ('match_orders_place_key', 'UNIQUE INDEX', '(match_id, team_id, place) WHERE (NOT voided)'),
      ('match_orders_position_key', 'UNIQUE INDEX',
       '(match_id, team_id, "position") WHERE (NOT voided)'),
      ('match_orders_match_idx', 'INDEX', '(match_id)'),
      ('match_orders_client_uuid_idx', 'INDEX', '(client_uuid)'),
      ('match_orders_team_id_idx', 'INDEX', '(team_id)'),
      ('match_orders_team_slot_id_idx', 'INDEX',
       '(team_slot_id) WHERE (team_slot_id IS NOT NULL)'),
      ('match_orders_staff_account_idx', 'INDEX', '(staff_account_id)')
    ) as r(name, kind, def)
   where pg_get_indexdef(to_regclass('public.' || r.name)) is distinct from
         'CREATE ' || r.kind || ' ' || r.name || ' ON public.match_orders USING btree ' || r.def;
  if wrong is not null then
    raise exception '0301: an index of match_orders is not as written: %', wrong;
  end if;

  if not exists (select 1 from pg_class c
                  where c.oid = 'public.match_orders'::regclass
                    and c.relrowsecurity
                    and c.relreplident = 'f')
     or (select array_agg(p.polcmd::text) from pg_policy p
          where p.polrelid = 'public.match_orders'::regclass) is distinct from array['r'] then
    raise exception '0301: match_orders has no RLS, not one read rule, or not its old row on each change';
  end if;
  if not exists (select 1 from pg_publication_tables
                  where pubname = 'supabase_realtime' and schemaname = 'public'
                    and tablename = 'match_orders') then
    raise exception '0301: match_orders is not in the supabase_realtime publication';
  end if;

  select string_agg(f.signature, '; ') into wrong
    from (values
      ('public.record_match_orders(uuid, uuid, jsonb, uuid, boolean, uuid, uuid)', 'v'),
      ('public.team_slot_is_referenced(uuid)', 's'),
      ('public.matches_refill_voids_lineups()', 'v')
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
    raise exception '0301: a function has the wrong volatility, is not SECURITY INVOKER, has no pinned search_path, or is open to a web role: %', wrong;
  end if;
  if (select count(*) from pg_proc p
       where p.pronamespace = 'public'::regnamespace and p.proname = 'record_match_orders') <> 1 then
    raise exception '0301: record_match_orders has more than one signature';
  end if;

  select string_agg(c.conname, ', ' order by c.conname) into wrong
    from pg_constraint c
   where c.contype = 'f'
     and c.confrelid = 'public.team_slots'::regclass;
  if wrong is distinct from 'exchanges_blue_team_slot_id_fkey, exchanges_red_team_slot_id_fkey, match_lineups_team_slot_id_fkey, match_orders_team_slot_id_fkey, match_penalties_team_slot_id_fkey, match_protests_team_slot_id_fkey' then
    raise exception '0301: the keys on team_slots are not the six team_slot_is_referenced asks: %', wrong;
  end if;

  select string_agg(r.col || ' is ' || coalesce(
           (select format_type(a.atttypid, a.atttypmod) || ' not null ' || a.attnotnull::text
                   || ' default ' || coalesce(pg_get_expr(d.adbin, d.adrelid), 'none')
              from pg_attribute a
              left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
             where a.attrelid = r.tbl::regclass and a.attname = r.col and not a.attisdropped),
           'missing'), '; ') into wrong
    from (values
      ('public.tournaments', 'blind_line_up', 'boolean not null true default false'),
      ('public.matches', 'orders_skipped_at', 'timestamp with time zone not null false default none')
    ) as r(tbl, col, def)
   where (select format_type(a.atttypid, a.atttypmod) || ' not null ' || a.attnotnull::text
                 || ' default ' || coalesce(pg_get_expr(d.adbin, d.adrelid), 'none')
            from pg_attribute a
            left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
           where a.attrelid = r.tbl::regclass and a.attname = r.col and not a.attisdropped)
         is distinct from r.def;
  if wrong is not null then
    raise exception '0301: a new column is not as written: %', wrong;
  end if;
end
$$;

notify pgrst, 'reload schema';
