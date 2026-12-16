-- 0320: a Pool stores its level (S2 part 3, the levels of a pool round; plan Task 4).
--
-- After round 1, Marie sends 16 Fighters to Upper Pools and 16 to Lower Pools. A Pool must know
-- which it is: the draw fills each level's Pools with that level's Fighters, the ranking places
-- Upper above Lower outside the bracket, and every screen says "Upper" or "Lower" beside its name.
--
-- WHAT CHANGES.
--   1. `pools.tier` text, null or 'upper' or 'lower'. Null: a round without levels, and every
--      round 1. The code says tier: "level" already means "tied with the row above" there.
--   2. `prepare_pool_round` (0315's body) writes each Pool's `tier`; so does `write_pool_round`
--      (0319's body, its own-ids check kept), on insert and on update, so a Pool that stays keeps
--      the level the plan gives it. A Pool's level is written by these two only.
--
-- THE RACE: none new. Both writers already run under the Tournament's round lock (0318), and the
-- level is part of the same write as the Pool's name and number.
--
-- WHAT DOES NOT CHANGE. Every other line of both bodies, their answers and their grants (SECURITY
-- INVOKER, search_path pinned, execute for service_role only). `pools` keeps its RLS and its read
-- rules: the level is as public as the Pool's name.

alter table public.pools add column if not exists tier text;
alter table public.pools drop constraint if exists pools_tier_known;
alter table public.pools add constraint pools_tier_known check (tier is null or tier in ('upper', 'lower'));

comment on column public.pools.tier is
  'The level of a Pool of a pool round with levels: upper or lower (S2 part 3, 0320). Null: a round without levels.';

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
    insert into public.pools (phase_id, name, sort_order, tier)
    values (new_phase, pool_row ->> 'name', (pool_row ->> 'sort_order')::integer, pool_row ->> 'tier')
    returning id into new_pool;
    pool_ids := pool_ids || new_pool;
    insert into public.matches (phase_id, pool_id, match_number_label, status, match_rules_id)
    select new_phase, new_pool, label, 'scheduled', p_match_rules
      from jsonb_array_elements_text(coalesce(pool_row -> 'labels', '[]'::jsonb)) as label;
  end loop;
  return jsonb_build_object('phaseId', new_phase, 'poolIds', to_jsonb(pool_ids));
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
  before_phase uuid;
  fought integer;
  now_pools uuid[];
  now_bouts uuid[];
  planned_pools uuid[];
  planned_bouts uuid[];
  w jsonb;
  b jsonb;
  the_pool uuid;
  old record;
  new_bout uuid;
  the_tournament uuid;
begin
  -- The Tournament's round lock first (0318), then the phase: as `renumber_prepared_rounds`, which
  -- this calls last, so a write of round 2 and one of round 3 queue, never deadlock.
  select tournament_id into the_tournament from public.phases where id = p_phase and type = 'pool';
  if found then
    perform pg_advisory_xact_lock(hashtextextended('pool_rounds:' || the_tournament::text, 0));
  end if;
  select id, tournament_id, round, drawn_at into ph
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
    -- The round before is over: it has bouts, and each is completed or voided.
    select id into before_phase from public.phases
     where tournament_id = ph.tournament_id and type = 'pool' and round = ph.round - 1;
    if before_phase is null
       or not exists (select 1 from public.matches where phase_id = before_phase)
       or exists (
         select 1 from public.matches
          where phase_id = before_phase and status not in ('completed', 'voided')
       ) then
      return 'not_over';
    end if;
  end if;
  -- The bouts fought that the write discards: the count the caller confirmed, or none.
  select count(*)::integer into fought from public.matches
   where phase_id = p_phase and status in ('running', 'paused', 'completed');
  if fought <> coalesce(p_discard, 0) then
    return 'count_changed';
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
  -- 0319: every Pool and bout the writes name is one of this round's. A plan is built from the
  -- round's own Pools, so another id is a caller's bug, never a race: refused loudly, nothing written.
  if exists (
       select 1 from jsonb_array_elements(coalesce(p_writes -> 'pools', '[]'::jsonb)) as p(pool_w)
        where pool_w ->> 'poolId' is not null and not ((pool_w ->> 'poolId')::uuid = any (now_pools))
     )
     or exists (
       select 1
         from jsonb_array_elements(coalesce(p_writes -> 'pools', '[]'::jsonb)) as p(pool_w),
              jsonb_array_elements(coalesce(pool_w -> 'bouts', '[]'::jsonb)) as bt(bout_w)
        where bout_w ->> 'boutId' is not null and not ((bout_w ->> 'boutId')::uuid = any (now_bouts))
     ) then
    raise exception 'write_pool_round: a Pool or bout of the writes is not in phase %', p_phase
      using errcode = '22023';
  end if;

  -- A Pool that goes takes its seats, its bouts and their referee duties with it (0179).
  delete from public.pools
   where phase_id = p_phase
     and id in (
       select x::uuid from jsonb_array_elements_text(coalesce(p_writes -> 'removePools', '[]'::jsonb)) as x
     );
  for w in select value from jsonb_array_elements(coalesce(p_writes -> 'pools', '[]'::jsonb)) loop
    if w ->> 'poolId' is null then
      insert into public.pools (phase_id, name, sort_order, tier)
      values (p_phase, w ->> 'name', (w ->> 'sortOrder')::integer, w ->> 'tier')
      returning id into the_pool;
    else
      the_pool := (w ->> 'poolId')::uuid;
      update public.pools
         set name = w ->> 'name', sort_order = (w ->> 'sortOrder')::integer, tier = w ->> 'tier'
       where id = the_pool and phase_id = p_phase;
    end if;
    if jsonb_typeof(w -> 'members') = 'array' then
      delete from public.pool_members where pool_members.pool_id = the_pool;
      insert into public.pool_members (pool_id, registration_id, seed)
      select the_pool, seat.value::uuid, seat.ordinality::integer
        from jsonb_array_elements_text(w -> 'members') with ordinality as seat(value, ordinality);
    end if;
    delete from public.matches
     where phase_id = p_phase
       and id in (
         select x::uuid from jsonb_array_elements_text(coalesce(w -> 'removeBouts', '[]'::jsonb)) as x
       );
    for b in select value from jsonb_array_elements(coalesce(w -> 'bouts', '[]'::jsonb)) loop
      if b ->> 'boutId' is null then
        insert into public.matches (
          phase_id, pool_id, match_number_label, status, match_rules_id,
          red_registration_id, blue_registration_id
        )
        values (
          p_phase, the_pool, b ->> 'label', 'scheduled', p_match_rules,
          (b ->> 'red')::uuid, (b ->> 'blue')::uuid
        );
        continue;
      end if;
      select id, red_registration_id, blue_registration_id, lice_id, scheduled_at,
             planned_duration_override_minutes
        into old
        from public.matches where id = (b ->> 'boutId')::uuid and phase_id = p_phase;
      if p_draw is null or (old.red_registration_id is null and old.blue_registration_id is null) then
        -- A bout with nobody in it: a pad refuses to start it, so it takes its names in place.
        update public.matches
           set match_number_label = b ->> 'label',
               red_registration_id = coalesce((b ->> 'red')::uuid, red_registration_id),
               blue_registration_id = coalesce((b ->> 'blue')::uuid, blue_registration_id)
         where id = old.id;
        continue;
      end if;
      -- A bout that had names never gets other names: a pad with no network may hold hits for it.
      -- A new bout takes its place, its piste, time and referee duties (the key is immediate, 0179).
      insert into public.matches (
        phase_id, pool_id, match_number_label, status, match_rules_id,
        red_registration_id, blue_registration_id, lice_id, scheduled_at,
        planned_duration_override_minutes
      )
      values (
        p_phase, the_pool, b ->> 'label', 'scheduled', p_match_rules,
        (b ->> 'red')::uuid, (b ->> 'blue')::uuid, old.lice_id, old.scheduled_at,
        old.planned_duration_override_minutes
      )
      returning id into new_bout;
      update public.referee_assignments set match_id = new_bout where match_id = old.id;
      delete from public.matches where id = old.id;
    end loop;
  end loop;

  if p_draw is not null then
    update public.phases
       set drawn_at = now(), config_json = coalesce(config_json, '{}'::jsonb) || jsonb_build_object('draw', p_draw)
     where id = p_phase;
  end if;
  perform public.renumber_prepared_rounds(ph.tournament_id);
  return 'done';
end;
$$;

revoke execute on function public.prepare_pool_round(uuid, integer, jsonb, uuid)
  from public, anon, authenticated;
grant execute on function public.prepare_pool_round(uuid, integer, jsonb, uuid) to service_role;
revoke execute on function public.write_pool_round(uuid, timestamptz, integer, uuid, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.write_pool_round(uuid, timestamptz, integer, uuid, jsonb, jsonb)
  to service_role;

notify pgrst, 'reload schema';
