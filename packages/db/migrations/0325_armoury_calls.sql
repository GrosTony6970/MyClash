-- 0325: Armoury calls, their rolls, and the weapon of a bout (the multi-weapon team Tournament,
-- slice 3 "the call"; rulings 1405, 1407-1411, 1420-1423; the armoury spec's calls 1-10).
--
-- Léa runs "Team Multi-weapon" for Lyon AMHE (an Armoury of 4 longswords, 3 sideswords, 2
-- rapiers, 0324). Before round 1 she ticks bout 1 of each Pool: one call. Every Fighter of those
-- bouts rolls a 20-sided dice for initiative; the highest picks first. Then each rolls for a weapon:
-- one face per weapon type, a face whose type is gone from the rack is rolled again. Anna, number 2
-- of Lyon A, gets a rapier for that bout only. The tablet, the hall TV and the public bout page show
-- "Anna: rapier".
--
-- WHAT CHANGES.
--   1. `armoury_calls`: one visit to the armoury of one Tournament. Who started it (no key, as
--      `match_lineups.by_user_id`), when, and when it was closed ("Done").
--   2. `armoury_call_matches`: the bouts of a call. `replaced` marks a link a newer call or a
--      re-fill took over; `armoury_call_matches_live_key` holds one live call per bout (call 9).
--   3. `armoury_rolls`: the history of a call, append-only. One row per face that counted: an
--      initiative (`face` of `faces` 20, rolled or typed), a fix of an initiative (ruling 1423:
--      `initiative_fix`, `fixes_seq` names the roll it corrects; both stay), a weapon roll (one row
--      per face of the press: `weapon` null for "none left", the type for the face that gave one),
--      a weapon set by hand (`set`), an exchange (`exchange`, one row per seat). `seq` orders the
--      call (1, 2, …, max + 1 under the call's lock); `client_uuid` is the press, on every row of
--      it, so a repeated press answers what it wrote. Closed to the public: the queue and the dice
--      are the organiser's (call 13).
--   4. `match_weapons`: the weapon in force per bout, team and Slot number (call 1): one live row
--      by `match_weapons_live_key`; a replaced row stays, voided, with why (`replaced` by a later
--      roll, set or exchange; `refill` when the pair of teams changes; `new_call` when a newer call
--      takes the bout). Public with a public Tournament's bout, as `match_orders` (0301): a row names
--      a team and a number, no person. Not in the realtime publication (spec, Data).
--   5. `armoury_start_call(…)` and `armoury_roll(…)`: the two writes, each under one lock.
--   6. `matches_refill_voids_lineups()` also voids the bout's live Match weapons (`refill`) and
--      marks its live link replaced (call 10): a weapon drawn against a team that left is no weapon
--      of the bout. Its trigger and the trigger's WHEN are not touched (0300).
--
-- THE KEYS. Every key CASCADEs: a delete of a Tournament, a bout or a team takes the rows that name
-- it. A NO ACTION key whose child and parent both die by cascade from one delete is refused by the
-- order the cascades run in (0237): every delete of bouts that hold rolls (a Pool rewrite, a phase
-- delete) would fail. `match_weapons.roll_id` cascades too: an exchange's two rows each name the
-- roll of their own seat, so a deleted bout takes only its own weapons.
--
-- THE WRITE.
--   `armoury_start_call(p_tournament_id, p_match_ids, p_replace, p_by_user_id)`: the Tournament
--   FOR SHARE, then the bouts FOR SHARE by id. Refusals, in this order (23514 unless named):
--     armoury_off                 the Tournament has no Armoury (or is gone)
--     armoury_match_elsewhere     a bout is not one of this Tournament's (or is gone)
--     armoury_side_unknown        a bout has a side with no team
--     armoury_match_started       a bout has started (`started_at` or a status past scheduled)
--     armoury_team_twice          one team is in two of the bouts
--     armoury_match_has_weapons   a bout is in a live call, and `p_replace` is false
--   With `p_replace`: the old calls of those bouts FOR UPDATE by id, their links `replaced`, the
--   bouts' live weapons voided `new_call`. Then the call and its links. Answers the call's id.
--
--   `armoury_roll(p_call_id, p_client_uuid, p_seen, p_kind, p_seats, p_types, p_by_user_id)`: the
--   call FOR UPDATE. A row of this call with `p_client_uuid` → its rows, nothing written. Then:
--     armoury_call_not_found      (P0001) the call is gone
--     armoury_off                 the Tournament's Armoury was switched off (ruling 1422)
--     armoury_call_moved          `p_seen` is not the count of the call's rolls, or `p_types` not
--                                 the stock's number of types now (the API made the faces from the
--                                 stock it read: a stock edited in between would bias the dice)
--   then the seats' bouts FOR SHARE and their teams FOR SHARE, by id, and per seat:
--     armoury_match_left_call     the bout has no live link to this call
--     armoury_seat_not_in_match   the team is neither side of the bout, read under the lock
--     armoury_seat_above_size     the number is above the team's size
--   `p_seats` is an ordered list `[{ matchId, teamId, number, faces?, face?, weapon?, fixesSeq? }]`.
--   Names compare by `lower(regexp_replace(regexp_replace(x, '\s+', ' ', 'g'), '^ | $', '', 'g'))`,
--   `armouryKey`'s rule (`@myclash/types/armoury`). By `p_kind`:
--     initiative       a row per seat: `faces[1]` rolled (`faces` 20), or `face` typed; 1-20 else
--                      armoury_face.
--     initiative_fix   one seat (armoury_seat_count), `face` 1-20 (armoury_face), `fixesSeq` an
--                      `initiative` row of that seat in this call (armoury_fix_unknown_roll).
--     weapon           per seat in order: the rack is the stock less the live weapons of the call's
--                      live bouts OTHER than this seat's own (ruling 1420: her weapon goes back
--                      first). An empty rack: no row (call 7). Else each face (1 to `p_types`, else
--                      armoury_face): a type with none left → a row with no weapon; the first with
--                      one → a row with it, the seat's live weapon voided `replaced`, a new one;
--                      stop. Faces spent with no weapon → armoury_faces_spent, nothing written.
--     set              one seat (armoury_seat_count), `weapon` a stock name (armoury_weapon_unknown),
--                      stored in the stock's spelling; no rack refusal (call 6).
--     exchange         two seats (armoury_seat_count), each with a live weapon
--                      (armoury_exchange_needs_two); each gets the other's.
--     any other kind   armoury_kind.
--   Answers the rows of the press, by `seq`.
--
-- THE RACES.
--   Two presses for one roll (two tablets, a double tap): the second waits on the call's lock, then
--   reads a count that moved and is refused armoury_call_moved; the same press twice answers its
--   rows. So the last weapon of the rack is given once.
--   Two starts at once for one bout: both pass the checks under FOR SHARE; the second insert of a
--   live link meets the first's on the partial key, waits for its commit and fails 23505 (the API
--   answers armoury_match_has_weapons).
--   A roll against a re-fill of one of its bouts: the roll reads the bout FOR SHARE, the re-fill's
--   UPDATE takes FOR NO KEY UPDATE, so one waits for the other (0300). A roll that waited reads the
--   new teams and is refused armoury_seat_not_in_match; a re-fill that waited voids the new weapon
--   (each statement of the trigger reads a fresh snapshot). Without the bout's FOR SHARE, a weapon
--   inserted while the re-fill ran would stay live on a bout its team left.
--   A start with `p_replace` against a roll of the old call: the start takes the bouts FOR SHARE and
--   then the old call FOR UPDATE; the roll holds the call FOR UPDATE and takes the bouts FOR SHARE.
--   The bout locks are shared, so the two never wait on each other in a cycle: the start waits for
--   the roll's commit, then voids its weapons `new_call`.
--   The stock edited during a call: read at each press, under the call's lock; `p_types` refuses a
--   press whose faces were made from another stock.
--
-- WHAT DOES NOT CHANGE. No existing table, rule, grant or column. The score: no ruleset reads a
-- Match weapon (a label, ruling 1317). The trigger of 0300 and its WHEN. The realtime publication.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- Four new tables, RLS on. One read rule, on `match_weapons`, for anon on public Matches, calling no
-- helper; the three others are closed (no rule). No write rule and no write grant: only the API
-- writes, through the two functions, with the service-role client. The functions: SECURITY INVOKER,
-- search_path pinned, EXECUTE revoked from PUBLIC and, by name, from anon and authenticated (the
-- Supabase image grants them by name, 0184), granted to service_role. The re-created trigger
-- function keeps its grants (CREATE OR REPLACE keeps them); the DO block reads them.

create table if not exists armoury_calls (
  id                 uuid primary key default gen_random_uuid(),
  tournament_id      uuid not null references tournaments (id) on delete cascade,
  started_at         timestamptz not null default now(),
  closed_at          timestamptz,
  started_by_user_id uuid
);

create index if not exists armoury_calls_tournament_idx
  on armoury_calls (tournament_id);

create table if not exists armoury_call_matches (
  call_id  uuid not null references armoury_calls (id) on delete cascade,
  match_id uuid not null references matches (id) on delete cascade,
  replaced boolean not null default false,
  primary key (call_id, match_id)
);

create unique index if not exists armoury_call_matches_live_key
  on armoury_call_matches (match_id) where not replaced;

create table if not exists armoury_rolls (
  id          uuid primary key default gen_random_uuid(),
  call_id     uuid not null references armoury_calls (id) on delete cascade,
  seq         integer not null check (seq >= 1),
  client_uuid uuid not null,
  match_id    uuid not null references matches (id) on delete cascade,
  team_id     uuid not null references teams (id) on delete cascade,
  number      integer not null check (number between 1 and 10),
  kind        text not null
              check (kind in ('initiative', 'initiative_fix', 'weapon', 'set', 'exchange')),
  fixes_seq   integer,
  face        integer,
  faces       integer,
  weapon      text,
  typed       boolean not null default false,
  by_user_id  uuid,
  created_at  timestamptz not null default now(),
  constraint armoury_rolls_fix_check check ((kind = 'initiative_fix') = (fixes_seq is not null)),
  constraint armoury_rolls_seq_key unique (call_id, seq)
);

create index if not exists armoury_rolls_client_uuid_idx
  on armoury_rolls (call_id, client_uuid);
create index if not exists armoury_rolls_match_idx
  on armoury_rolls (match_id);
create index if not exists armoury_rolls_team_id_idx
  on armoury_rolls (team_id);

create table if not exists match_weapons (
  id            uuid primary key default gen_random_uuid(),
  match_id      uuid not null references matches (id) on delete cascade,
  team_id       uuid not null references teams (id) on delete cascade,
  number        integer not null check (number between 1 and 10),
  weapon        text not null check (btrim(weapon) <> ''),
  roll_id       uuid not null references armoury_rolls (id) on delete cascade,
  voided        boolean not null default false,
  voided_reason text check (voided_reason in ('replaced', 'refill', 'new_call')),
  created_at    timestamptz not null default now()
);

create unique index if not exists match_weapons_live_key
  on match_weapons (match_id, team_id, number) where not voided;
create index if not exists match_weapons_match_idx
  on match_weapons (match_id);
create index if not exists match_weapons_team_id_idx
  on match_weapons (team_id);
create index if not exists match_weapons_roll_idx
  on match_weapons (roll_id);

alter table armoury_calls enable row level security;
alter table armoury_call_matches enable row level security;
alter table armoury_rolls enable row level security;
alter table match_weapons enable row level security;

drop policy if exists "match_weapons_select" on match_weapons;
create policy "match_weapons_select" on match_weapons for select
  using (
    exists (
      select 1
      from matches m
      join phases p on p.id = m.phase_id
      join tournaments t on t.id = p.tournament_id
      join events e on e.id = t.event_id
      where m.id = match_weapons.match_id
        and e.status in ('published','running','completed')
        and t.status in ('published','running','completed')
    )
  );

create or replace function public.armoury_start_call(
  p_tournament_id uuid,
  p_match_ids     uuid[],
  p_replace       boolean,
  p_by_user_id    uuid
)
returns uuid
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_armoury jsonb;
  v_bouts   uuid[];
  v_bad     uuid;
  v_call    uuid;
begin
  select t.armoury into v_armoury from public.tournaments t where t.id = p_tournament_id for share;
  if v_armoury is null then
    raise exception using errcode = '23514',
      message = 'armoury_off: the Tournament has no Armoury';
  end if;

  v_bouts := array(select distinct x from unnest(p_match_ids) x where x is not null order by 1);
  perform 1 from public.matches m where m.id = any (v_bouts) order by m.id for share;

  select x into v_bad from unnest(v_bouts) x
   where not exists (select 1 from public.matches m join public.phases p on p.id = m.phase_id
                      where m.id = x and p.tournament_id = p_tournament_id)
   limit 1;
  if v_bad is not null then
    raise exception using errcode = '23514',
      message = 'armoury_match_elsewhere: a bout is not one of this Tournament''s',
      detail = jsonb_build_object('matchId', v_bad)::text;
  end if;

  select m.id into v_bad from public.matches m
   where m.id = any (v_bouts) and (m.red_team_id is null or m.blue_team_id is null)
   order by m.id limit 1;
  if v_bad is not null then
    raise exception using errcode = '23514',
      message = 'armoury_side_unknown: a bout has a side with no team',
      detail = jsonb_build_object('matchId', v_bad)::text;
  end if;

  select m.id into v_bad from public.matches m
   where m.id = any (v_bouts) and (m.started_at is not null or m.status <> 'scheduled')
   order by m.id limit 1;
  if v_bad is not null then
    raise exception using errcode = '23514',
      message = 'armoury_match_started: a bout has started',
      detail = jsonb_build_object('matchId', v_bad)::text;
  end if;

  select s.team into v_bad
    from (select m.red_team_id as team from public.matches m where m.id = any (v_bouts)
          union all
          select m.blue_team_id from public.matches m where m.id = any (v_bouts)) s
   group by s.team having count(*) > 1
   order by s.team limit 1;
  if v_bad is not null then
    raise exception using errcode = '23514',
      message = 'armoury_team_twice: one team is in two bouts of the call',
      detail = jsonb_build_object('teamId', v_bad)::text;
  end if;

  if exists (select 1 from public.armoury_call_matches l
              where l.match_id = any (v_bouts) and not l.replaced) then
    if not p_replace then
      select l.match_id into v_bad from public.armoury_call_matches l
       where l.match_id = any (v_bouts) and not l.replaced order by l.match_id limit 1;
      raise exception using errcode = '23514',
        message = 'armoury_match_has_weapons: a bout is in a live call',
        detail = jsonb_build_object('matchId', v_bad)::text;
    end if;
    perform 1 from public.armoury_calls c
     where c.id in (select l.call_id from public.armoury_call_matches l
                     where l.match_id = any (v_bouts) and not l.replaced)
     order by c.id for update;
    update public.armoury_call_matches l set replaced = true
     where l.match_id = any (v_bouts) and not l.replaced;
    update public.match_weapons w set voided = true, voided_reason = 'new_call'
     where w.match_id = any (v_bouts) and not w.voided;
  end if;

  insert into public.armoury_calls (tournament_id, started_by_user_id)
  values (p_tournament_id, p_by_user_id)
  returning id into v_call;
  insert into public.armoury_call_matches (call_id, match_id)
  select v_call, x from unnest(v_bouts) x;
  return v_call;
end;
$$;

comment on function public.armoury_start_call(uuid, uuid[], boolean, uuid) is
  'Starts an Armoury call over the bouts ticked, or replaces their live call; answers the call (0325).';

revoke all on function public.armoury_start_call(uuid, uuid[], boolean, uuid) from public;
revoke execute on function public.armoury_start_call(uuid, uuid[], boolean, uuid)
  from anon, authenticated;
grant execute on function public.armoury_start_call(uuid, uuid[], boolean, uuid) to service_role;

create or replace function public.armoury_roll(
  p_call_id     uuid,
  p_client_uuid uuid,
  p_seen        integer,
  p_kind        text,
  p_seats       jsonb,
  p_types       integer,
  p_by_user_id  uuid
)
returns setof public.armoury_rolls
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_tournament uuid;
  v_stock      jsonb;
  v_types      integer;
  v_seq        integer;
  v_count      integer;
  v_seat       jsonb;
  v_match      uuid;
  v_team       uuid;
  v_number     integer;
  v_red        uuid;
  v_blue       uuid;
  v_size       integer;
  v_face       integer;
  v_fix        integer;
  v_name       text;
  v_left       integer;
  v_roll       uuid;
  v_given      boolean;
  v_any        boolean;
  v_seats      integer := jsonb_array_length(coalesce(p_seats, '[]'::jsonb));
  v_held       text[];
begin
  select c.tournament_id into v_tournament
    from public.armoury_calls c where c.id = p_call_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'armoury_call_not_found: the call is gone',
      detail = jsonb_build_object('callId', p_call_id)::text;
  end if;

  if exists (select 1 from public.armoury_rolls r
              where r.call_id = p_call_id and r.client_uuid = p_client_uuid) then
    return query select r.* from public.armoury_rolls r
                  where r.call_id = p_call_id and r.client_uuid = p_client_uuid order by r.seq;
    return;
  end if;

  select t.armoury into v_stock from public.tournaments t where t.id = v_tournament;
  if v_stock is null then
    raise exception using errcode = '23514', message = 'armoury_off: the Armoury was switched off';
  end if;
  v_types := jsonb_array_length(v_stock);
  select count(*)::integer, coalesce(max(r.seq), 0) into v_count, v_seq
    from public.armoury_rolls r where r.call_id = p_call_id;
  if v_count is distinct from p_seen or v_types is distinct from p_types then
    raise exception using errcode = '23514',
      message = 'armoury_call_moved: the call has moved, read again',
      detail = jsonb_build_object('seen', v_count, 'types', v_types)::text;
  end if;

  if p_kind not in ('initiative', 'initiative_fix', 'weapon', 'set', 'exchange') then
    raise exception using errcode = '23514', message = 'armoury_kind: no such roll';
  end if;
  if (p_kind in ('initiative_fix', 'set') and v_seats <> 1)
     or (p_kind = 'exchange' and v_seats <> 2)
     or (p_kind in ('initiative', 'weapon') and v_seats < 1) then
    raise exception using errcode = '23514', message = 'armoury_seat_count: not the seats this roll takes';
  end if;

  perform 1 from public.matches m
   where m.id in (select (s ->> 'matchId')::uuid from jsonb_array_elements(p_seats) s)
   order by m.id for share;
  perform 1 from public.teams t
   where t.id in (select (s ->> 'teamId')::uuid from jsonb_array_elements(p_seats) s)
   order by t.id for share;

  for v_seat in select s from jsonb_array_elements(p_seats) s loop
    v_match := (v_seat ->> 'matchId')::uuid;
    v_team := (v_seat ->> 'teamId')::uuid;
    v_number := (v_seat ->> 'number')::integer;
    if not exists (select 1 from public.armoury_call_matches l
                    where l.call_id = p_call_id and l.match_id = v_match and not l.replaced) then
      raise exception using errcode = '23514',
        message = 'armoury_match_left_call: a bout is no longer in this call',
        detail = jsonb_build_object('matchId', v_match)::text;
    end if;
    select m.red_team_id, m.blue_team_id into v_red, v_blue from public.matches m where m.id = v_match;
    if v_team is null or (v_team is distinct from v_red and v_team is distinct from v_blue) then
      raise exception using errcode = '23514',
        message = 'armoury_seat_not_in_match: the team is not a side of the bout',
        detail = jsonb_build_object('matchId', v_match, 'teamId', v_team)::text;
    end if;
    select t.size into v_size from public.teams t where t.id = v_team;
    if v_number is null or v_number < 1 or v_number > v_size then
      raise exception using errcode = '23514',
        message = 'armoury_seat_above_size: the number is not one of the team',
        detail = jsonb_build_object('teamId', v_team, 'number', v_number)::text;
    end if;
  end loop;

  if p_kind in ('initiative', 'initiative_fix') then
    for v_seat in select s from jsonb_array_elements(p_seats) s loop
      v_face := coalesce((v_seat -> 'faces' ->> 0)::integer, (v_seat ->> 'face')::integer);
      if v_face is null or v_face not between 1 and 20 then
        raise exception using errcode = '23514', message = 'armoury_face: a face outside the dice';
      end if;
      v_fix := null;
      if p_kind = 'initiative_fix' then
        v_fix := (v_seat ->> 'fixesSeq')::integer;
        if not exists (select 1 from public.armoury_rolls r
                        where r.call_id = p_call_id and r.seq = v_fix and r.kind = 'initiative'
                          and r.match_id = (v_seat ->> 'matchId')::uuid
                          and r.team_id = (v_seat ->> 'teamId')::uuid
                          and r.number = (v_seat ->> 'number')::integer) then
          raise exception using errcode = '23514',
            message = 'armoury_fix_unknown_roll: no initiative of this seat has that number';
        end if;
      end if;
      v_seq := v_seq + 1;
      insert into public.armoury_rolls (call_id, seq, client_uuid, match_id, team_id, number, kind,
                                        fixes_seq, face, faces, typed, by_user_id)
      values (p_call_id, v_seq, p_client_uuid, (v_seat ->> 'matchId')::uuid,
              (v_seat ->> 'teamId')::uuid, (v_seat ->> 'number')::integer, p_kind, v_fix, v_face, 20,
              p_kind = 'initiative_fix' or v_seat -> 'faces' is null, p_by_user_id);
    end loop;

  elsif p_kind = 'weapon' then
    for v_seat in select s from jsonb_array_elements(p_seats) s loop
      v_match := (v_seat ->> 'matchId')::uuid;
      v_team := (v_seat ->> 'teamId')::uuid;
      v_number := (v_seat ->> 'number')::integer;
      -- The rack: the stock less the live weapons of the call's live bouts, this seat's own out.
      v_held := array(
        select lower(regexp_replace(regexp_replace(w.weapon, '\s+', ' ', 'g'), '^ | $', '', 'g'))
          from public.match_weapons w
          join public.armoury_call_matches l on l.match_id = w.match_id
         where l.call_id = p_call_id and not l.replaced and not w.voided
           and not (w.match_id = v_match and w.team_id = v_team and w.number = v_number));
      select exists (
        select 1 from jsonb_array_elements(v_stock) k
         where (k ->> 'count')::integer > cardinality(array_positions(v_held,
                 lower(regexp_replace(regexp_replace(k ->> 'name', '\s+', ' ', 'g'), '^ | $', '', 'g')))))
        into v_any;
      continue when not v_any;
      v_given := false;
      for v_face in select (f)::integer from jsonb_array_elements_text(coalesce(v_seat -> 'faces', '[]')) f loop
        if v_face not between 1 and p_types then
          raise exception using errcode = '23514', message = 'armoury_face: a face outside the dice';
        end if;
        v_name := v_stock -> (v_face - 1) ->> 'name';
        v_left := (v_stock -> (v_face - 1) ->> 'count')::integer - cardinality(array_positions(v_held,
                    lower(regexp_replace(regexp_replace(v_name, '\s+', ' ', 'g'), '^ | $', '', 'g'))));
        v_seq := v_seq + 1;
        insert into public.armoury_rolls (call_id, seq, client_uuid, match_id, team_id, number, kind,
                                          face, faces, weapon, typed, by_user_id)
        values (p_call_id, v_seq, p_client_uuid, v_match, v_team, v_number, 'weapon', v_face,
                p_types, case when v_left > 0 then v_name end, false, p_by_user_id)
        returning id into v_roll;
        if v_left > 0 then
          update public.match_weapons w set voided = true, voided_reason = 'replaced'
           where w.match_id = v_match and w.team_id = v_team and w.number = v_number and not w.voided;
          insert into public.match_weapons (match_id, team_id, number, weapon, roll_id)
          values (v_match, v_team, v_number, v_name, v_roll);
          v_given := true;
          exit;
        end if;
      end loop;
      if not v_given then
        raise exception using errcode = '23514',
          message = 'armoury_faces_spent: the faces sent gave no weapon';
      end if;
    end loop;

  elsif p_kind = 'set' then
    v_seat := p_seats -> 0;
    select k ->> 'name' into v_name from jsonb_array_elements(v_stock) k
     where lower(regexp_replace(regexp_replace(k ->> 'name', '\s+', ' ', 'g'), '^ | $', '', 'g'))
         = lower(regexp_replace(regexp_replace(coalesce(v_seat ->> 'weapon', ''), '\s+', ' ', 'g'),
                                '^ | $', '', 'g'))
     limit 1;
    if v_name is null then
      raise exception using errcode = '23514',
        message = 'armoury_weapon_unknown: the weapon is not in the Armoury';
    end if;
    v_seq := v_seq + 1;
    insert into public.armoury_rolls (call_id, seq, client_uuid, match_id, team_id, number, kind,
                                      weapon, typed, by_user_id)
    values (p_call_id, v_seq, p_client_uuid, (v_seat ->> 'matchId')::uuid,
            (v_seat ->> 'teamId')::uuid, (v_seat ->> 'number')::integer, 'set', v_name, true,
            p_by_user_id)
    returning id into v_roll;
    update public.match_weapons w set voided = true, voided_reason = 'replaced'
     where w.match_id = (v_seat ->> 'matchId')::uuid and w.team_id = (v_seat ->> 'teamId')::uuid
       and w.number = (v_seat ->> 'number')::integer and not w.voided;
    insert into public.match_weapons (match_id, team_id, number, weapon, roll_id)
    values ((v_seat ->> 'matchId')::uuid, (v_seat ->> 'teamId')::uuid,
            (v_seat ->> 'number')::integer, v_name, v_roll);

  else
    -- exchange: each seat takes the other's live weapon; each new weapon names its own seat's row.
    v_held := array(
      select w.weapon from jsonb_array_elements(p_seats) with ordinality s(v, k)
        join public.match_weapons w
          on w.match_id = (s.v ->> 'matchId')::uuid and w.team_id = (s.v ->> 'teamId')::uuid
         and w.number = (s.v ->> 'number')::integer and not w.voided
       order by s.k);
    if cardinality(v_held) <> 2 then
      raise exception using errcode = '23514',
        message = 'armoury_exchange_needs_two: both seats need a weapon';
    end if;
    for v_seat, v_fix in select s.v, s.k::integer
                           from jsonb_array_elements(p_seats) with ordinality s(v, k) order by s.k loop
      v_name := v_held[3 - v_fix];
      v_seq := v_seq + 1;
      insert into public.armoury_rolls (call_id, seq, client_uuid, match_id, team_id, number, kind,
                                        weapon, typed, by_user_id)
      values (p_call_id, v_seq, p_client_uuid, (v_seat ->> 'matchId')::uuid,
              (v_seat ->> 'teamId')::uuid, (v_seat ->> 'number')::integer, 'exchange', v_name, true,
              p_by_user_id)
      returning id into v_roll;
      update public.match_weapons w set voided = true, voided_reason = 'replaced'
       where w.match_id = (v_seat ->> 'matchId')::uuid and w.team_id = (v_seat ->> 'teamId')::uuid
         and w.number = (v_seat ->> 'number')::integer and not w.voided;
      insert into public.match_weapons (match_id, team_id, number, weapon, roll_id)
      values ((v_seat ->> 'matchId')::uuid, (v_seat ->> 'teamId')::uuid,
              (v_seat ->> 'number')::integer, v_name, v_roll);
    end loop;
  end if;

  return query select r.* from public.armoury_rolls r
                where r.call_id = p_call_id and r.client_uuid = p_client_uuid order by r.seq;
end;
$$;

comment on function public.armoury_roll(uuid, uuid, integer, text, jsonb, integer, uuid) is
  'Writes one press of an Armoury call (initiative, its fix, weapon, set, exchange) under the call''s lock; answers the press''s rows (0325).';

revoke all on function public.armoury_roll(uuid, uuid, integer, text, jsonb, integer, uuid)
  from public;
revoke execute on function public.armoury_roll(uuid, uuid, integer, text, jsonb, integer, uuid)
  from anon, authenticated;
grant execute on function public.armoury_roll(uuid, uuid, integer, text, jsonb, integer, uuid)
  to service_role;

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

  -- The Match weapons of both sides too (0325, call 10): weapons are drawn again against a new
  -- team, and the bout leaves its call, so a new call can take it.
  update public.match_weapons w
     set voided = true,
         voided_reason = 'refill'
   where w.match_id = new.id
     and not w.voided;
  update public.armoury_call_matches l
     set replaced = true
   where l.match_id = new.id
     and not l.replaced;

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
  'A bout whose pair of teams changes voids its line-ups, its declared Orders and its Match weapons, takes it out of its Armoury call, and empties the stamps of its voided hits (0300, 0301, 0325, ruling 1199).';

-- Prove it landed, from the catalog only (it also runs on production: no row is written).
do $$
declare
  wrong text;
begin
  -- Every key and its delete rule.
  select string_agg(r.tbl || '.' || r.name || ' is ' || coalesce(
           (select pg_get_constraintdef(c.oid) from pg_constraint c
             where c.conrelid = r.tbl::regclass and c.conname = r.name), 'missing'), '; ') into wrong
    from (values
      ('public.armoury_calls', 'armoury_calls_tournament_id_fkey',
       'FOREIGN KEY (tournament_id) REFERENCES tournaments(id) ON DELETE CASCADE'),
      ('public.armoury_call_matches', 'armoury_call_matches_call_id_fkey',
       'FOREIGN KEY (call_id) REFERENCES armoury_calls(id) ON DELETE CASCADE'),
      ('public.armoury_call_matches', 'armoury_call_matches_match_id_fkey',
       'FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE'),
      ('public.armoury_rolls', 'armoury_rolls_call_id_fkey',
       'FOREIGN KEY (call_id) REFERENCES armoury_calls(id) ON DELETE CASCADE'),
      ('public.armoury_rolls', 'armoury_rolls_match_id_fkey',
       'FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE'),
      ('public.armoury_rolls', 'armoury_rolls_team_id_fkey',
       'FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE'),
      ('public.armoury_rolls', 'armoury_rolls_seq_key', 'UNIQUE (call_id, seq)'),
      ('public.armoury_rolls', 'armoury_rolls_fix_check',
       'CHECK (((kind = ''initiative_fix''::text) = (fixes_seq IS NOT NULL)))'),
      ('public.match_weapons', 'match_weapons_match_id_fkey',
       'FOREIGN KEY (match_id) REFERENCES matches(id) ON DELETE CASCADE'),
      ('public.match_weapons', 'match_weapons_team_id_fkey',
       'FOREIGN KEY (team_id) REFERENCES teams(id) ON DELETE CASCADE'),
      ('public.match_weapons', 'match_weapons_roll_id_fkey',
       'FOREIGN KEY (roll_id) REFERENCES armoury_rolls(id) ON DELETE CASCADE')
    ) as r(tbl, name, def)
   where (select pg_get_constraintdef(c.oid) from pg_constraint c
           where c.conrelid = r.tbl::regclass and c.conname = r.name) is distinct from r.def;
  if wrong is not null then
    raise exception '0325: a key or check is not as written: %', wrong;
  end if;

  -- The partial keys, built, not quoted (`db:review` would read a quoted one as a statement).
  select string_agg(r.name || ' is ' || coalesce(pg_get_indexdef(to_regclass('public.' || r.name)),
           'missing'), '; ') into wrong
    from (values
      ('armoury_call_matches_live_key', 'armoury_call_matches', '(match_id) WHERE (NOT replaced)'),
      ('match_weapons_live_key', 'match_weapons', '(match_id, team_id, number) WHERE (NOT voided)')
    ) as r(name, tbl, def)
   where pg_get_indexdef(to_regclass('public.' || r.name)) is distinct from
         'CREATE UNIQUE INDEX ' || r.name || ' ON public.' || r.tbl || ' USING btree ' || r.def;
  if wrong is not null then
    raise exception '0325: a live key is not as written: %', wrong;
  end if;

  -- RLS on everywhere; one read rule on match_weapons, none on the three others.
  select string_agg(r.tbl, ', ') into wrong
    from (values ('armoury_calls', 0), ('armoury_call_matches', 0), ('armoury_rolls', 0),
                 ('match_weapons', 1)) as r(tbl, rules)
   where not (select c.relrowsecurity from pg_class c where c.oid = ('public.' || r.tbl)::regclass)
      or (select count(*) from pg_policy p where p.polrelid = ('public.' || r.tbl)::regclass)
         <> r.rules
      or (r.rules = 1 and (select array_agg(p.polcmd::text) from pg_policy p
                            where p.polrelid = ('public.' || r.tbl)::regclass)
                          is distinct from array['r'])
      or has_table_privilege('anon', 'public.' || r.tbl, 'insert, update, delete')
      or has_table_privilege('authenticated', 'public.' || r.tbl, 'insert, update, delete');
  if wrong is not null then
    raise exception '0325: RLS, a rule or a web write is not as written on: %', wrong;
  end if;
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
              and tablename in ('armoury_calls', 'armoury_call_matches', 'armoury_rolls',
                                'match_weapons')) then
    raise exception '0325: an armoury table is in the realtime publication';
  end if;

  select string_agg(f.signature, '; ') into wrong
    from (values
      ('public.armoury_start_call(uuid, uuid[], boolean, uuid)'),
      ('public.armoury_roll(uuid, uuid, integer, text, jsonb, integer, uuid)'),
      ('public.matches_refill_voids_lineups()')
    ) as f(signature)
   where not exists (select 1 from pg_proc p
                      where p.oid = f.signature::regprocedure
                        and p.provolatile = 'v'
                        and not p.prosecdef
                        and p.proconfig = array['search_path=public, pg_catalog']
                        and not has_function_privilege('anon', p.oid, 'execute')
                        and not has_function_privilege('authenticated', p.oid, 'execute')
                        and has_function_privilege('service_role', p.oid, 'execute'));
  if wrong is not null then
    raise exception '0325: a function is not VOLATILE SECURITY INVOKER with a pinned search_path, or is open to a web role: %', wrong;
  end if;
end
$$;

notify pgrst, 'reload schema';
