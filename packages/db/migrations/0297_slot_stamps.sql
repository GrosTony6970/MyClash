-- 0297: a hit, a card and a protest of a team Match say who was on the piste (team Tournaments,
-- slice 2a; rulings 1180, 1184), and the colour swap moves it (ruling 1193).
--
-- Anna is on the piste for Lyon, at number 1, when she lands a hit. The hit records her row of the
-- team and the number on the piste: a STAMP. A card and a protest record the stamp of the side they
-- name.
--
-- WHAT CHANGES.
--   1. `exchanges` takes a stamp per colour: `red_team_slot_id` and `red_position`,
--      `blue_team_slot_id` and `blue_position`. `match_penalties` and `match_protests` take one:
--      `team_slot_id` and `position`. The names say `team_slot`: `bracket_slot_id` and the
--      programme's slots exist. Every column is null on every row written before this migration,
--      and on an individual Match: the API clears a stamp on a side that is no team (no key here
--      says so). On a team with no named member the row is null, since no row of it exists; the
--      number is null too only while the pad sends none (slice 2b sends a stamp only for a side
--      with a named member). Nothing refuses a number there: ruling 1179 takes a number with no row.
--   2. A number is 1 to 10, as a team's size. A row comes with its number (`…_stamp_has_number`); a
--      number may come with no row, for a member the pad cannot name (ruling 1179).
--   3. A partial index on each new key: a delete of a Slot asks which rows name it.
--   4. `swap_exchange_sides` again: the body of 0295, word for word, and four assignments more, so
--      the two stamps of a hit swap with its colour and its points, on every row of the bout, the
--      voided ones, the doubles and the no-exchange rows too. A card and a protest name their side
--      by its Registration or its team, not by colour, so their stamp follows it.
--
-- THE KEYS. The four are checked at commit (0237): a row and the Slot it names both die by cascade
-- from one Tournament; the cascade probe lists them. They refuse the delete of a Slot a stamp names.
--
-- THE RACE. A roster save that drops a member at the same moment as the swap: the Slot is named by
-- the hit before and after the swap, in one column or the other, so neither answer changes.
--
-- WHAT DOES NOT CHANGE. The score: no ruleset reads a stamp. The rest of `swap_exchange_sides`: its
-- signature, the closed rounds, its two refusals and its answer. No row is written.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- No new table, rule or grant on a table. The read rules of the three tables find a row by its
-- Match, so they read the new columns as the others: who was on the piste is public wherever the
-- Match is, over the live channel too, as `team_slots` (0281) and `match_lineups` (0296) are. No web
-- role writes them (0238, 0247, 0276).
-- `swap_exchange_sides` as 0295: SECURITY INVOKER, search_path pinned, all three grant statements.

-- A guard: this migration writes no row, so no deferred check is pending. Keys of these tables are
-- DEFERRED (0237), and an ALTER behind a pending check would fail 55006 if a row were written above.
set constraints all immediate;

alter table public.exchanges
  add column if not exists red_team_slot_id uuid references public.team_slots (id)
    deferrable initially deferred,
  add column if not exists red_position smallint check (red_position between 1 and 10),
  add column if not exists blue_team_slot_id uuid references public.team_slots (id)
    deferrable initially deferred,
  add column if not exists blue_position smallint check (blue_position between 1 and 10),
  drop constraint if exists exchanges_red_stamp_has_number,
  add constraint exchanges_red_stamp_has_number
    check (red_team_slot_id is null or red_position is not null),
  drop constraint if exists exchanges_blue_stamp_has_number,
  add constraint exchanges_blue_stamp_has_number
    check (blue_team_slot_id is null or blue_position is not null);
create index if not exists exchanges_red_team_slot_id_idx
  on public.exchanges (red_team_slot_id) where red_team_slot_id is not null;
create index if not exists exchanges_blue_team_slot_id_idx
  on public.exchanges (blue_team_slot_id) where blue_team_slot_id is not null;

alter table public.match_penalties
  add column if not exists team_slot_id uuid references public.team_slots (id)
    deferrable initially deferred,
  add column if not exists position smallint check (position between 1 and 10),
  drop constraint if exists match_penalties_stamp_has_number,
  add constraint match_penalties_stamp_has_number
    check (team_slot_id is null or position is not null);
create index if not exists match_penalties_team_slot_id_idx
  on public.match_penalties (team_slot_id) where team_slot_id is not null;

alter table public.match_protests
  add column if not exists team_slot_id uuid references public.team_slots (id)
    deferrable initially deferred,
  add column if not exists position smallint check (position between 1 and 10),
  drop constraint if exists match_protests_stamp_has_number,
  add constraint match_protests_stamp_has_number
    check (team_slot_id is null or position is not null);
create index if not exists match_protests_team_slot_id_idx
  on public.match_protests (team_slot_id) where team_slot_id is not null;

create or replace function public.swap_exchange_sides(p_match_id uuid)
returns public.matches
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  v_match public.matches;
begin
  -- The right-hand side reads the row as it was: each pair swaps in one step.
  update public.matches
     set red_registration_id  = blue_registration_id,
         blue_registration_id = red_registration_id,
         red_team_id          = blue_team_id,
         blue_team_id         = red_team_id,
         red_score            = blue_score,
         blue_score           = red_score,
         red_round_wins       = blue_round_wins,
         blue_round_wins      = red_round_wins,
         rounds_json          = case
           when jsonb_typeof(rounds_json) = 'array' then (
             select coalesce(
                      jsonb_agg(
                        r.round || jsonb_build_object(
                          'redScore', r.round -> 'blueScore',
                          'blueScore', r.round -> 'redScore',
                          'winnerColor', case r.round ->> 'winnerColor'
                                           when 'red' then 'blue'
                                           when 'blue' then 'red'
                                         end)
                        order by r.place),
                      '[]'::jsonb)
               from jsonb_array_elements(rounds_json) with ordinality as r(round, place))
           else rounds_json
         end
   where id = p_match_id
  returning * into v_match;
  if not found then
    raise exception using errcode = 'P0001',
      message = 'match_not_found: the bout no longer exists',
      detail = jsonb_build_object('matchId', p_match_id)::text;
  end if;

  -- Asked after the update, which holds the row's lock: the raise undoes it.
  if v_match.status = 'completed'
     and v_match.end_reason in ('black_card', 'forfeit', 'override')
     and exists (select 1 from public.match_forfeits f
                  where f.match_id = p_match_id
                    and f.voided_at is null
                    and f.replaced_at is null) then
    raise exception using errcode = 'P0001',
      message = 'match_held_by_forfeit: a live forfeit record holds the bout',
      detail = jsonb_build_object('matchId', p_match_id)::text;
  end if;

  update public.exchanges
     set first_striker_color = case first_striker_color
                                 when 'red' then 'blue'
                                 when 'blue' then 'red'
                               end,
         red_score_delta     = blue_score_delta,
         blue_score_delta    = red_score_delta,
         red_team_slot_id    = blue_team_slot_id,
         blue_team_slot_id   = red_team_slot_id,
         red_position        = blue_position,
         blue_position       = red_position
   where match_id = p_match_id;

  return v_match;
end;
$$;

comment on function public.swap_exchange_sides(uuid) is
  'Swaps a bout''s two sides, its stored score, its closed rounds, and every hit''s colour, points and slot stamps, in one call (0294, 0295, 0297).';

revoke all on function public.swap_exchange_sides(uuid)
  from public;

-- Named explicitly: the image grants EXECUTE to these two by name, and a role-specific grant
-- survives a revoke aimed at PUBLIC (see 0184).
revoke execute on function public.swap_exchange_sides(uuid)
  from anon, authenticated;

grant execute on function public.swap_exchange_sides(uuid)
  to service_role;

-- Prove it landed, from the catalog only (it also runs on production: no row is written). Each new
-- column nullable with no default; every check, key and index by its exact text; the function's
-- posture, once.
do $$
declare
  wrong text;
begin
  select string_agg(r.tbl || '.' || r.name, ', ') into wrong
    from (values
      ('exchanges', 'red_team_slot_id', 'uuid'), ('exchanges', 'red_position', 'smallint'),
      ('exchanges', 'blue_team_slot_id', 'uuid'), ('exchanges', 'blue_position', 'smallint'),
      ('match_penalties', 'team_slot_id', 'uuid'), ('match_penalties', 'position', 'smallint'),
      ('match_protests', 'team_slot_id', 'uuid'), ('match_protests', 'position', 'smallint')
    ) as r(tbl, name, kind)
   where not exists (select 1 from information_schema.columns c
                      where c.table_schema = 'public' and c.table_name = r.tbl
                        and c.column_name = r.name and c.data_type = r.kind
                        and c.is_nullable = 'YES' and c.column_default is null);
  if wrong is not null then
    raise exception '0297: a stamp column is missing, of another type, NOT NULL or has a default: %', wrong;
  end if;

  select string_agg(r.tbl || '.' || r.name || ' is ' || coalesce(
           (select pg_get_constraintdef(c.oid) from pg_constraint c
             where c.conrelid = ('public.' || r.tbl)::regclass and c.conname = r.name),
           'missing'), '; ') into wrong
    from (values
      ('exchanges', 'exchanges_red_position_check',
       'CHECK (((red_position >= 1) AND (red_position <= 10)))'),
      ('exchanges', 'exchanges_blue_position_check',
       'CHECK (((blue_position >= 1) AND (blue_position <= 10)))'),
      ('match_penalties', 'match_penalties_position_check',
       'CHECK ((("position" >= 1) AND ("position" <= 10)))'),
      ('match_protests', 'match_protests_position_check',
       'CHECK ((("position" >= 1) AND ("position" <= 10)))'),
      ('exchanges', 'exchanges_red_stamp_has_number',
       'CHECK (((red_team_slot_id IS NULL) OR (red_position IS NOT NULL)))'),
      ('exchanges', 'exchanges_blue_stamp_has_number',
       'CHECK (((blue_team_slot_id IS NULL) OR (blue_position IS NOT NULL)))'),
      ('match_penalties', 'match_penalties_stamp_has_number',
       'CHECK (((team_slot_id IS NULL) OR ("position" IS NOT NULL)))'),
      ('match_protests', 'match_protests_stamp_has_number',
       'CHECK (((team_slot_id IS NULL) OR ("position" IS NOT NULL)))'),
      ('exchanges', 'exchanges_red_team_slot_id_fkey',
       'FOREIGN KEY (red_team_slot_id) REFERENCES team_slots(id) DEFERRABLE INITIALLY DEFERRED'),
      ('exchanges', 'exchanges_blue_team_slot_id_fkey',
       'FOREIGN KEY (blue_team_slot_id) REFERENCES team_slots(id) DEFERRABLE INITIALLY DEFERRED'),
      ('match_penalties', 'match_penalties_team_slot_id_fkey',
       'FOREIGN KEY (team_slot_id) REFERENCES team_slots(id) DEFERRABLE INITIALLY DEFERRED'),
      ('match_protests', 'match_protests_team_slot_id_fkey',
       'FOREIGN KEY (team_slot_id) REFERENCES team_slots(id) DEFERRABLE INITIALLY DEFERRED')
    ) as r(tbl, name, def)
   where (select pg_get_constraintdef(c.oid) from pg_constraint c
           where c.conrelid = ('public.' || r.tbl)::regclass and c.conname = r.name)
         is distinct from r.def;
  if wrong is not null then
    raise exception '0297: a check or a key of a stamp is not as written: %', wrong;
  end if;

  -- The index text is built, not written: `db:review` would read a quoted one as a statement.
  select string_agg(r.tbl || '_' || r.col || '_idx is ' || coalesce(
           pg_get_indexdef(to_regclass('public.' || r.tbl || '_' || r.col || '_idx')), 'missing'),
           '; ') into wrong
    from (values
      ('exchanges', 'red_team_slot_id'), ('exchanges', 'blue_team_slot_id'),
      ('match_penalties', 'team_slot_id'), ('match_protests', 'team_slot_id')
    ) as r(tbl, col)
   where pg_get_indexdef(to_regclass('public.' || r.tbl || '_' || r.col || '_idx'))
         is distinct from
         'CREATE INDEX ' || r.tbl || '_' || r.col || '_idx ON public.' || r.tbl ||
         ' USING btree (' || r.col || ') WHERE (' || r.col || ' IS NOT NULL)';
  if wrong is not null then
    raise exception '0297: an index of a stamp is not as written: %', wrong;
  end if;

  if not exists (select 1 from pg_proc p
                  where p.oid = 'public.swap_exchange_sides(uuid)'::regprocedure
                    and p.provolatile = 'v'
                    and not p.prosecdef
                    and p.proconfig = array['search_path=public, pg_catalog']
                    and not has_function_privilege('anon', p.oid, 'execute')
                    and not has_function_privilege('authenticated', p.oid, 'execute')
                    and has_function_privilege('service_role', p.oid, 'execute')) then
    raise exception '0297: swap_exchange_sides is not VOLATILE, not SECURITY INVOKER, has no pinned search_path, or is open to a web role';
  end if;
  if (select count(*) from pg_proc p
       where p.pronamespace = 'public'::regnamespace and p.proname = 'swap_exchange_sides') <> 1 then
    raise exception '0297: swap_exchange_sides has more than one signature';
  end if;
end
$$;

notify pgrst, 'reload schema';
