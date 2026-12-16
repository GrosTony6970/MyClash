-- 0321: an Upper seat goes to the best Lower Fighter, and her Lower seat to the next one (S2 part 3,
-- the levels of a pool round; the operator's decision 59; plan Task 9).
--
-- Round 2 has levels. Ann leaves her Upper Pool before her first bout. The next Fighter in line is
-- Cleo, the best Lower Fighter: she moves up into Ann's seat, and Eve, the best Fighter who went
-- home, takes Cleo's Lower seat. Two seats change in one click, or none does.
--
-- WHAT CHANGES. `move_up_pool_seat(p_phase, p_out, p_up, p_in, p_match_rules)`:
--   1. takes the Tournament's round lock first (0318's advisory lock), so it queues with the draw,
--      the renumbering and every other move-up of the Tournament;
--   2. answers `gone` when Ann has no seat in the round, `up_gone` when Cleo has none, and
--      `not_tiers` unless Ann sits in an Upper Pool and Cleo in a Lower one;
--   3. then, in one block, gives Cleo's seat to Eve (`replace_pool_seat`, 0316) and Ann's seat to
--      Cleo. An answer that is not `done` raises MU001 with it, and the block's handler returns it:
--      the block's writes are rolled back, so a second step refused leaves the first unwritten.
--      The first step's answers come back as `up_gone`, `up_taken`, `up_round_over`, `up_started`,
--      `up_forfeit_recorded`; the second step's as they are. Only MU001 is caught: `replace_pool_seat`'s
--      own P0002, and any other fault, still fail the call.
--
-- THE RACE: two move-ups for one seat at once meet the round's lock; the second waits, then reads
-- `gone`. A pad's Start on one of the two Fighters' bouts is waited for inside `replace_pool_seat`
-- (it locks her bouts), then refuses.
--
-- WHAT DOES NOT CHANGE. `replace_pool_seat` and `pool_seat_replace_refusal` (0316, 0318). Grants:
-- SECURITY INVOKER, search_path pinned, execute for service_role only.

create or replace function public.move_up_pool_seat(
  p_phase uuid,
  p_out uuid,
  p_up uuid,
  p_in uuid,
  p_match_rules uuid
)
returns text
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  the_tournament uuid;
  out_tier text;
  up_tier text;
  answer text;
begin
  select tournament_id into the_tournament from public.phases where id = p_phase and type = 'pool';
  if not found then
    raise exception 'pool phase % not found', p_phase using errcode = 'P0002';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('pool_rounds:' || the_tournament::text, 0));

  select p.tier into out_tier
    from public.pool_members pm join public.pools p on p.id = pm.pool_id
   where p.phase_id = p_phase and pm.registration_id = p_out;
  if not found then
    return 'gone';
  end if;
  select p.tier into up_tier
    from public.pool_members pm join public.pools p on p.id = pm.pool_id
   where p.phase_id = p_phase and pm.registration_id = p_up;
  if not found then
    return 'up_gone';
  end if;
  if out_tier is distinct from 'upper' or up_tier is distinct from 'lower' then
    return 'not_tiers';
  end if;

  begin
    answer := public.replace_pool_seat(p_phase, p_up, p_in, p_match_rules);
    if answer <> 'done' then
      raise exception using errcode = 'MU001', message = 'up_' || answer;
    end if;
    answer := public.replace_pool_seat(p_phase, p_out, p_up, p_match_rules);
    if answer <> 'done' then
      raise exception using errcode = 'MU001', message = answer;
    end if;
  exception when sqlstate 'MU001' then
    return sqlerrm;
  end;
  return 'done';
end;
$$;

comment on function public.move_up_pool_seat(uuid, uuid, uuid, uuid, uuid) is
  'Gives an Upper seat of a pool round to a Lower Fighter, and her Lower seat to a reserve, both or neither, under the round''s lock (0321).';

revoke execute on function public.move_up_pool_seat(uuid, uuid, uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.move_up_pool_seat(uuid, uuid, uuid, uuid, uuid) to service_role;

notify pgrst, 'reload schema';
