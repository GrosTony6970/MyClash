-- 0302: the duel of a line-up row (team Tournaments, slice 6 "series of duels"; rulings 1238-1245,
-- 1308-1310; the plan's Calls 15 and 16).
--
-- Lyon meets Paris in a series of three duels: Anna against Marc, then Ben against Paul, then
-- Chloé against Yann. At each duel's Start the official picks who fights for each team, and the
-- tablet records the pick as a line-up row (0296). The row now says which duel it is for: the pair
-- of duel 2 is the live rows with `duel = 2` of each team, the last turn of each (`onPisteRow`'s
-- rule). A level series in a bracket goes to one extra duel (ruling 1241): ten duels at most
-- (ruling 1239), and the extra one, so 11.
--
-- WHAT CHANGES.
--   1. `match_lineups.duel smallint`, null or 1 to 11, checked by name
--      (`match_lineups_duel_check`). No default: a relay row says no duel, and so does a pad of
--      before slice 6, which sends none. No index: the pair is read by `match_id`
--      (`match_lineups_match_idx`, 0296), with the rest of the bout's rows.
--   2. `record_match_lineup(…)` takes `p_duel`, last. The old signature is dropped first: a second
--      overload would answer a call of ten names, and PostgREST picks a function by its names. The
--      body is 0296's, with `duel` in the insert and in the overwrite.
--
-- THE WRITE. As 0296: a new turn is inserted; a stored turn is overwritten by a later tap, or by
-- the tap that corrects it (`p_rewrites`); a tie or an earlier tap keeps the stored row. The
-- overwrite now also sets `duel = excluded.duel`: a correction of a turn moves its duel with it (a
-- pick entered for duel 2 and corrected for duel 3 is duel 3's), and a later tap of the turn takes
-- its own duel. A duel out of 1 to 11 is refused by the check (23514); the API refuses it first,
-- as a body of another shape.
--
-- THE RACES. Those of 0296, unchanged: the duel is one more column of the same row, written by the
-- same single statement, under the same lock on the Match. The server does not refuse a pick of a
-- member who already fought (Call 14): a line-up never blocks a hit (ruling 1192), and after a
-- "Wrong Fighter" (ruling 1309) the server could not tell a fix from a second duel.
--
-- WHAT DOES NOT CHANGE. The table's keys, indexes, read rule, RLS, the publication and the old row
-- on each change (the new column rides them all). No other function reads `duel`. The score: no
-- ruleset reads a line-up (hard rule 1). The archive copies every column of the row; the personal
-- export reads `*`.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- No new table; RLS stays on with its one read rule (`match_lineups_select`, 0296), which covers
-- the new column. The re-created function keeps 0296's posture: SECURITY INVOKER, search_path
-- pinned, revoked from PUBLIC, then from anon and authenticated BY NAME (the image grants EXECUTE
-- to both on every new function, 0184), granted to service_role only. The API calls it only
-- through the service-role client.

alter table public.match_lineups
  add column if not exists duel smallint,
  add constraint match_lineups_duel_check check (duel between 1 and 11);

drop function if exists public.record_match_lineup(
  uuid, uuid, uuid, integer, integer, uuid, timestamptz, uuid, uuid, uuid
);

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
  p_rewrites         uuid,
  p_duel             smallint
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
  -- FOR SHARE: a re-fill of the Match's teams waits for this write, or this read for it (0296).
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
    staff_account_id, duel
  )
  values (
    p_client_uuid, p_match_id, p_team_id, p_turn, p_position, p_team_slot_id, p_occurred_at,
    p_by_user_id, p_staff_account_id, p_duel
  )
  on conflict (match_id, team_id, turn) where not voided do update
     set client_uuid      = excluded.client_uuid,
         position         = excluded.position,
         team_slot_id     = excluded.team_slot_id,
         duel             = excluded.duel,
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

comment on function public.record_match_lineup(uuid, uuid, uuid, integer, integer, uuid, timestamptz, uuid, uuid, uuid, smallint) is
  'Records who is on the piste for a team''s turn, and the duel it is for: the later tap wins, or the tap that corrects it; answers the stored row (0296, 0302).';

revoke all on function public.record_match_lineup(uuid, uuid, uuid, integer, integer, uuid, timestamptz, uuid, uuid, uuid, smallint)
  from public;

-- Named explicitly: the image grants EXECUTE to these two by name, and a role-specific grant
-- survives a revoke aimed at PUBLIC (see 0184).
revoke execute on function public.record_match_lineup(uuid, uuid, uuid, integer, integer, uuid, timestamptz, uuid, uuid, uuid, smallint)
  from anon, authenticated;

grant execute on function public.record_match_lineup(uuid, uuid, uuid, integer, integer, uuid, timestamptz, uuid, uuid, uuid, smallint)
  to service_role;

-- Prove it landed, from the catalog only (it also runs on production: no row is written): the
-- column, its type, null allowed and no default; its check by its exact text; RLS still on with
-- the one read rule; one `record_match_lineup`, of the new signature, its posture once; the old
-- signature gone.
do $$
declare
  found_def text;
begin
  select format_type(a.atttypid, a.atttypmod) || ' not null ' || a.attnotnull::text
         || ' default ' || coalesce(pg_get_expr(d.adbin, d.adrelid), 'none')
    into found_def
    from pg_attribute a
    left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
   where a.attrelid = 'public.match_lineups'::regclass and a.attname = 'duel'
     and not a.attisdropped;
  if found_def is distinct from 'smallint not null false default none' then
    raise exception '0302: match_lineups.duel is not as written: %', coalesce(found_def, 'missing');
  end if;

  select pg_get_constraintdef(c.oid) into found_def
    from pg_constraint c
   where c.conrelid = 'public.match_lineups'::regclass and c.conname = 'match_lineups_duel_check';
  if found_def is distinct from 'CHECK (((duel >= 1) AND (duel <= 11)))' then
    raise exception '0302: match_lineups_duel_check is not as written: %', coalesce(found_def, 'missing');
  end if;

  if not exists (select 1 from pg_class c
                  where c.oid = 'public.match_lineups'::regclass and c.relrowsecurity)
     or (select array_agg(p.polcmd::text) from pg_policy p
          where p.polrelid = 'public.match_lineups'::regclass) is distinct from array['r'] then
    raise exception '0302: match_lineups has no RLS, or not one read rule';
  end if;

  if to_regprocedure('public.record_match_lineup(uuid, uuid, uuid, integer, integer, uuid, timestamptz, uuid, uuid, uuid)') is not null then
    raise exception '0302: the old record_match_lineup of ten arguments is still there';
  end if;
  if not exists (select 1 from pg_proc p
                  where p.oid = 'public.record_match_lineup(uuid, uuid, uuid, integer, integer, uuid, timestamptz, uuid, uuid, uuid, smallint)'::regprocedure
                    and p.provolatile = 'v'
                    and not p.prosecdef
                    and p.proconfig = array['search_path=public, pg_catalog']
                    and not has_function_privilege('anon', p.oid, 'execute')
                    and not has_function_privilege('authenticated', p.oid, 'execute')
                    and has_function_privilege('service_role', p.oid, 'execute')) then
    raise exception '0302: record_match_lineup is not VOLATILE, not SECURITY INVOKER, has no pinned search_path, or is open to a web role';
  end if;
  if (select count(*) from pg_proc p
       where p.pronamespace = 'public'::regnamespace and p.proname = 'record_match_lineup') <> 1 then
    raise exception '0302: record_match_lineup has more than one signature';
  end if;
end
$$;

notify pgrst, 'reload schema';
