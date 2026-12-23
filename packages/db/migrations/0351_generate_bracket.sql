-- 0351: Generate Bracket writes the whole bracket or nothing (ruling 1087).
--
-- Marie presses "Generate bracket" for 8 Fighters. The API wrote the phase, then its slots, then one bout
-- per slot, then the id of the bronze slot, each in a call of its own. A call that failed after the slots
-- left a bracket drawn on the page with no bout: nothing to put on the schedule, nothing to score. On a
-- redraw the old bracket was deleted first, in another call, with its times, its pistes and its referees.
-- And two presses at once both read "no bracket" and wrote two: no page could repair that.
--
-- WHAT CHANGES. One function, `generate_bracket(p_tournament, p_replaces, p_discard, p_type,
-- p_match_rules, p_config, p_slots)`: the delete of the bracket phase it replaces (`p_replaces`, null on a
-- first press), the new phase, its slots, their bouts and the bronze slot's id in the settings, in one
-- transaction. The API's Generate Bracket is its one caller. `p_slots` is `[{ round, position,
-- sourceAType, sourceARef, sourceBType, sourceBRef, bout, bronze }]`, in the order of the rows. Who meets
-- whom, which slot has a bout and which one is the bronze match are the API's (`@myclash/rules`): this
-- function holds no rule of a bracket. What the API must have made is refused (P0004) before anything is
-- deleted: no slot at all, a type that is no bracket's, settings that are no object, which would replace the
-- bracket by one with nothing in it; and a slot without one of the eight keys: the `source_*` columns take
-- null, so a key misspelt in the API would write slots that nobody feeds.
--
-- THE ANSWERS, each given before any change:
--   { answer: 'stale' }          `p_replaces` is no longer this Tournament's bracket phase;
--   { answer: 'exists' }         a bracket phase stands that `p_replaces` does not name;
--   { answer: 'count_changed', fought }  the bouts running, paused or completed are not `p_discard`;
--   { answer: 'done', phaseId, replaced: { matches, played } }, how many bouts went with the old bracket,
--                                and how many of them were no longer `scheduled`.
-- A format or a kind that takes no such bracket is the phase trigger's (0322). It writes nothing either.
-- `exists` is the one guard against two brackets, under lock 1. No unique index says it again: this
-- function and the restore of an archive are the only writers of a bracket phase.
--
-- THE RACES. The locks, in this order and no other:
--   1. The Tournament's row FOR NO KEY UPDATE. Two presses queue: the second sees the first's bracket. So
--      do a save of the rules (`stamp_match_rules`, 0232), of the teams (0346), an Armoury call (0325) and
--      `generate_pools` (0348): each locks this row before any bout. The phase trigger (0322) wants it FOR
--      SHARE at the insert, and has it. Never FOR UPDATE: a card names the Tournament, its foreign key
--      takes FOR KEY SHARE, and a card given on a pad would wait for the bracket (hard rule 3).
--   2. The replaced phase FOR UPDATE. "Delete bracket" and a bout made by hand hold it: none can arrive
--      after lock 3.
--   3. Its bouts FOR UPDATE, in id order. The Armoury (0325) and the referee writes (0336, 0338, 0339)
--      lock bouts in id order. A pad's Start being saved is waited for, then counted.
-- What can still wait on this in a circle, and Postgres then ends one of the two (40P01, nothing of it
-- written):
--   - a referee swap (0341), which locks the duty, then its bout;
--   - one statement over several bouts or slots of the old bracket, in another order than by id: the
--     programme placed (`programme_place_bouts`, 0231), timed again (`programme_retime_bouts`, 0231) or
--     cleared, whole or one block of it, the piste of several bouts, the delete of a piste or of an entrant.
-- When it ends this one, the API says "somebody else was changing this Tournament". When it ends the
-- other, that door answers its own fault, and its person presses again.
--
-- WHAT DOES NOT CHANGE. No table, no column, no data, and the columns each row is written with.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- SECURITY INVOKER, search_path pinned, EXECUTE revoked from PUBLIC and, by name, from anon and
-- authenticated (0184), granted to service_role. It writes only tables the web roles cannot write (0247).
-- The DO block below proves the posture from the catalog.

create or replace function public.generate_bracket(
  p_tournament  uuid,
  p_replaces    uuid,
  p_discard     integer,
  p_type        text,
  p_match_rules uuid,
  p_config      jsonb,
  p_slots       jsonb
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  gone      integer;
  played    integer;
  fought    integer;
  new_phase uuid;
begin
  -- What the API must have made. Null-safe: a test that gives null raises nothing.
  if jsonb_typeof(p_slots) is distinct from 'array' or p_slots = '[]'::jsonb
     or (p_type in ('single_elim', 'double_elim')) is not true
     or jsonb_typeof(p_config) is distinct from 'object' then
    raise exception 'a bracket needs its slots, its type and its settings' using errcode = 'P0004';
  end if;
  if exists (select 1 from jsonb_array_elements(p_slots) as s(slot)
              where not s.slot ?& array['round', 'position', 'sourceAType', 'sourceARef',
                                        'sourceBType', 'sourceBRef', 'bout', 'bronze']
                 or jsonb_typeof(s.slot -> 'bout') is distinct from 'boolean'
                 or jsonb_typeof(s.slot -> 'bronze') is distinct from 'boolean') then
    raise exception 'a slot of the bracket misses a key' using errcode = 'P0004';
  end if;

  -- 1. The Tournament.
  perform 1 from public.tournaments t where t.id = p_tournament for no key update;
  if not found then
    raise exception 'Tournament % not found', p_tournament using errcode = 'P0002';
  end if;

  -- 2 and 3. The bracket it replaces, and its bouts.
  if p_replaces is not null then
    perform 1 from public.phases
      where id = p_replaces and tournament_id = p_tournament
        and type in ('single_elim', 'double_elim')
      for update;
    if not found then
      return jsonb_build_object('answer', 'stale');
    end if;
    perform 1 from public.matches where phase_id = p_replaces order by id for update;
  end if;

  if exists (select 1 from public.phases
              where tournament_id = p_tournament and type in ('single_elim', 'double_elim')
                and id is distinct from p_replaces) then
    return jsonb_build_object('answer', 'exists');
  end if;
  -- The bouts that go with the old bracket: all, those not `scheduled` any more, and those fought, which
  -- are the count the caller confirmed, or none.
  select count(*), count(*) filter (where status <> 'scheduled'),
         count(*) filter (where status in ('running', 'paused', 'completed'))
    into gone, played, fought
    from public.matches where phase_id = p_replaces;
  if fought <> coalesce(p_discard, 0) then
    return jsonb_build_object('answer', 'count_changed', 'fought', fought);
  end if;

  -- The old bracket goes with its slots, bouts, hits, cards and referee duties (ON DELETE CASCADE).
  delete from public.phases where id = p_replaces;

  insert into public.phases (tournament_id, type, sort_order, status, config_json)
  values (p_tournament, p_type, 2, 'pending', p_config)
  returning id into new_phase;

  insert into public.bracket_slots (
    phase_id, round, position, source_a_type, source_a_ref, source_b_type, source_b_ref
  )
  select new_phase, (s.slot ->> 'round')::integer, (s.slot ->> 'position')::integer,
         s.slot ->> 'sourceAType', s.slot ->> 'sourceARef',
         s.slot ->> 'sourceBType', s.slot ->> 'sourceBRef'
    from jsonb_array_elements(p_slots) with ordinality as s(slot, at)
   order by s.at;

  -- A bout for each slot that has one, though nobody is in it yet: the schedule places it before anything
  -- is fought. Its label is the place in the round, which the bout's code is made from (LSW-R16-M1).
  insert into public.matches (
    phase_id, bracket_slot_id, match_rules_id, match_number_label, status, red_score, blue_score
  )
  select new_phase, b.id, p_match_rules, b.position::text, 'scheduled', 0, 0
    from jsonb_array_elements(p_slots) with ordinality as s(slot, at)
    join public.bracket_slots b on b.phase_id = new_phase
     and b.round = (s.slot ->> 'round')::integer and b.position = (s.slot ->> 'position')::integer
   where (s.slot ->> 'bout')::boolean
   order by s.at;

  update public.phases ph
     set config_json = ph.config_json || jsonb_build_object('bronzeSlotId', b.id)
    from jsonb_array_elements(p_slots) as s(slot)
    join public.bracket_slots b on b.phase_id = new_phase
     and b.round = (s.slot ->> 'round')::integer and b.position = (s.slot ->> 'position')::integer
   where ph.id = new_phase and (s.slot ->> 'bronze')::boolean;

  return jsonb_build_object('answer', 'done', 'phaseId', new_phase,
                            'replaced', jsonb_build_object('matches', gone, 'played', played));
end;
$$;

comment on function public.generate_bracket(uuid, uuid, integer, text, uuid, jsonb, jsonb) is
  'Makes a Tournament''s bracket phase with every slot and bout, in place of the phase p_replaces, or nothing: done, stale, exists or count_changed (0351).';

revoke all on function public.generate_bracket(uuid, uuid, integer, text, uuid, jsonb, jsonb) from public;
revoke execute on function public.generate_bracket(uuid, uuid, integer, text, uuid, jsonb, jsonb)
  from anon, authenticated;
grant execute on function public.generate_bracket(uuid, uuid, integer, text, uuid, jsonb, jsonb)
  to service_role;

-- Prove it landed, from the catalog only (it also runs on production: no row is written).
do $$
begin
  if not exists (select 1 from pg_proc p
                  where p.oid = 'public.generate_bracket(uuid, uuid, integer, text, uuid, jsonb, jsonb)'::regprocedure
                    and p.provolatile = 'v'
                    and not p.prosecdef
                    and p.proconfig = array['search_path=public, pg_catalog']
                    and not has_function_privilege('anon', p.oid, 'execute')
                    and not has_function_privilege('authenticated', p.oid, 'execute')
                    and has_function_privilege('service_role', p.oid, 'execute')) then
    raise exception '0351: generate_bracket is not VOLATILE SECURITY INVOKER with a pinned search_path, or is open to a web role';
  end if;
end
$$;

notify pgrst, 'reload schema';
