-- 0315: a pool round is prepared before the round before it ends (the Tournament wizard, S2 part 2,
-- "two or three pool rounds"; spec `docs/superpowers/specs/2026-12-13-pool-rounds-design.md`,
-- "Preparing and drawing"; decisions 30 and 34, spec call 9).
--
-- On Friday Marie prepares round 2: 24 Fighters will go on, so 4 Pools of 6, 60 bouts with nobody in
-- them. She gives them pistes, times and referees. On Saturday afternoon the draw puts the names in.
--
-- WHAT CHANGES.
--   1. `prepare_pool_round(tournament, round, pools, match rules)`: in one transaction the round's
--      phase (`drawn_at` null), its Pools and their bouts with no side. `pools` is
--      `[{ name, sort_order, labels }]`. A second writer of the same round meets the unique index of
--      0313 (23505): the API answers 409 `round_already_prepared`. An insert that fails leaves no
--      phase.
--   2. `write_pool_round(phase, seen drawn_at, discard, match rules, writes, draw)`: the one writer of
--      a round that exists. Its phase FOR NO KEY UPDATE first, then its bouts FOR UPDATE, so a pad's
--      Start being saved is waited for and then seen. It answers `already_drawn` when the round's
--      `drawn_at` is not the one the caller saw, `stale` when its Pools or bouts are not the ones
--      planned from, else writes every change and answers `done`. `writes` is
--      `{ plannedPools, plannedBouts, removePools, pools: [{ poolId | null, name, sortOrder,
--      removeBouts, bouts: [{ boutId | null, label }] }] }`: each Pool keeps its row, its referees and
--      the bouts it keeps; a bout it lacks is added with no time. A draw (`draw` not null) is not
--      written yet: refused 0A000 until the next slice of this migration. Its last statement is
--      `renumber_prepared_rounds`, in the same transaction.
--   3. `renumber_prepared_rounds(tournament)`: for each round not drawn, in order, its Pools take the
--      numbers after the highest Pool of the rounds before (never into a gap, never one used twice):
--      `sort_order`, a name of the form `Pool <n>` (a name typed by hand stays) and the Pool part of
--      the stored bout labels (`L1-P5-M01`). It locks the phases it changes and leaves round 1 and a
--      drawn round alone. Answers how many Pools moved. The API numbers a new round by the same rule
--      (`poolsBefore`).
--
-- WHAT DOES NOT CHANGE. No table, no column, no data.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- Three functions, SECURITY INVOKER, search_path pinned, closed to the web roles by name (execute
-- revoked from public, anon and authenticated), granted to the service role. They write only
-- tables the web roles cannot write (0247).

create or replace function public.prepare_pool_round(
  p_tournament uuid,
  p_round integer,
  p_pools jsonb,
  p_match_rules uuid
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  new_phase uuid;
  pool_row jsonb;
  new_pool uuid;
  pool_ids uuid[] := '{}';
begin
  insert into public.phases (tournament_id, type, round, sort_order, status, config_json)
  values (p_tournament, 'pool', p_round, 1, 'pending', '{}'::jsonb)
  returning id into new_phase;
  for pool_row in select value from jsonb_array_elements(coalesce(p_pools, '[]'::jsonb)) loop
    insert into public.pools (phase_id, name, sort_order)
    values (new_phase, pool_row ->> 'name', (pool_row ->> 'sort_order')::integer)
    returning id into new_pool;
    pool_ids := pool_ids || new_pool;
    insert into public.matches (phase_id, pool_id, match_number_label, status, match_rules_id)
    select new_phase, new_pool, label, 'scheduled', p_match_rules
      from jsonb_array_elements_text(coalesce(pool_row -> 'labels', '[]'::jsonb)) as label;
  end loop;
  return jsonb_build_object('phaseId', new_phase, 'poolIds', to_jsonb(pool_ids));
end;
$$;

create or replace function public.renumber_prepared_rounds(p_tournament uuid)
returns integer
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  ph record;
  pl record;
  before_n integer := 0;
  i integer;
  moved integer := 0;
begin
  perform 1 from public.phases
   where tournament_id = p_tournament and type = 'pool' and round > 1 and drawn_at is null
   for no key update;
  for ph in
    select id, round, drawn_at from public.phases
     where tournament_id = p_tournament and type = 'pool'
     order by round
  loop
    if ph.round > 1 and ph.drawn_at is null then
      i := 0;
      for pl in
        select id, name, sort_order from public.pools where phase_id = ph.id order by sort_order, id
      loop
        if pl.sort_order <> before_n + i then
          moved := moved + 1;
        end if;
        update public.pools
           set sort_order = before_n + i,
               name = case when pl.name ~ '^Pool [0-9]+$' then 'Pool ' || (before_n + i + 1) else pl.name end
         where id = pl.id
           and (sort_order <> before_n + i
                or (pl.name ~ '^Pool [0-9]+$' and pl.name <> 'Pool ' || (before_n + i + 1)));
        update public.matches
           set match_number_label =
                 regexp_replace(match_number_label, '-P[^-]+-', '-P' || (before_n + i + 1) || '-')
         where pool_id = pl.id
           and match_number_label is distinct from
                 regexp_replace(match_number_label, '-P[^-]+-', '-P' || (before_n + i + 1) || '-');
        i := i + 1;
      end loop;
    end if;
    -- After the highest number of this round: a drawn round keeps its own, gaps included.
    before_n := greatest(
      before_n,
      coalesce((select max(sort_order) + 1 from public.pools where phase_id = ph.id), before_n)
    );
  end loop;
  return moved;
end;
$$;

create or replace function public.write_pool_round(
  p_phase uuid,
  p_seen_drawn_at timestamptz,
  p_discard integer,
  p_match_rules uuid,
  p_writes jsonb,
  p_draw jsonb
)
returns text
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  ph record;
  now_pools uuid[];
  now_bouts uuid[];
  planned_pools uuid[];
  planned_bouts uuid[];
  w jsonb;
  b jsonb;
  pool_id uuid;
begin
  select id, tournament_id, drawn_at into ph
    from public.phases where id = p_phase and type = 'pool'
     for no key update;
  if not found then
    raise exception 'pool phase % not found', p_phase using errcode = 'P0002';
  end if;
  -- A pad's Start being saved is waited for, then seen.
  perform 1 from public.matches where phase_id = p_phase for update;
  if ph.drawn_at is distinct from p_seen_drawn_at then
    return 'already_drawn';
  end if;
  if p_draw is not null then
    raise exception 'write_pool_round: a draw is not written yet' using errcode = '0A000';
  end if;

  select coalesce(array_agg(id order by id), '{}') into now_pools
    from public.pools where phase_id = p_phase;
  select coalesce(array_agg(id order by id), '{}') into now_bouts
    from public.matches where phase_id = p_phase;
  select coalesce(array_agg(x::uuid order by x::uuid), '{}') into planned_pools
    from jsonb_array_elements_text(coalesce(p_writes -> 'plannedPools', '[]'::jsonb)) as x;
  select coalesce(array_agg(x::uuid order by x::uuid), '{}') into planned_bouts
    from jsonb_array_elements_text(coalesce(p_writes -> 'plannedBouts', '[]'::jsonb)) as x;
  if now_pools <> planned_pools or now_bouts <> planned_bouts then
    return 'stale';
  end if;

  -- A Pool that goes takes its seats, its bouts and their referee duties with it (0179).
  delete from public.pools
   where phase_id = p_phase
     and id in (
       select x::uuid from jsonb_array_elements_text(coalesce(p_writes -> 'removePools', '[]'::jsonb)) as x
     );
  for w in select value from jsonb_array_elements(coalesce(p_writes -> 'pools', '[]'::jsonb)) loop
    if w ->> 'poolId' is null then
      insert into public.pools (phase_id, name, sort_order)
      values (p_phase, w ->> 'name', (w ->> 'sortOrder')::integer)
      returning id into pool_id;
    else
      pool_id := (w ->> 'poolId')::uuid;
      update public.pools
         set name = w ->> 'name', sort_order = (w ->> 'sortOrder')::integer
       where id = pool_id and phase_id = p_phase;
    end if;
    delete from public.matches
     where phase_id = p_phase
       and id in (
         select x::uuid from jsonb_array_elements_text(coalesce(w -> 'removeBouts', '[]'::jsonb)) as x
       );
    for b in select value from jsonb_array_elements(coalesce(w -> 'bouts', '[]'::jsonb)) loop
      if b ->> 'boutId' is null then
        insert into public.matches (phase_id, pool_id, match_number_label, status, match_rules_id)
        values (p_phase, pool_id, b ->> 'label', 'scheduled', p_match_rules);
      else
        update public.matches
           set match_number_label = b ->> 'label'
         where id = (b ->> 'boutId')::uuid and phase_id = p_phase
           and match_number_label is distinct from b ->> 'label';
      end if;
    end loop;
  end loop;

  perform public.renumber_prepared_rounds(ph.tournament_id);
  return 'done';
end;
$$;

comment on function public.prepare_pool_round(uuid, integer, jsonb, uuid) is
  'Makes a pool round''s phase, its Pools and their bouts with no side, in one step (0315).';
comment on function public.write_pool_round(uuid, timestamptz, integer, uuid, jsonb, jsonb) is
  'The one writer of a pool round that exists, under its phase''s lock: answers done, already_drawn or stale (0315).';
comment on function public.renumber_prepared_rounds(uuid) is
  'Numbers the Pools of every pool round not drawn after the rounds before it: sort order, name, bout labels (0315).';

revoke execute on function public.prepare_pool_round(uuid, integer, jsonb, uuid)
  from public, anon, authenticated;
grant execute on function public.prepare_pool_round(uuid, integer, jsonb, uuid) to service_role;
revoke execute on function public.write_pool_round(uuid, timestamptz, integer, uuid, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.write_pool_round(uuid, timestamptz, integer, uuid, jsonb, jsonb)
  to service_role;
revoke execute on function public.renumber_prepared_rounds(uuid) from public, anon, authenticated;
grant execute on function public.renumber_prepared_rounds(uuid) to service_role;

notify pgrst, 'reload schema';
