-- 0351: Generate Bracket writes the whole bracket or nothing (ruling 1087), and says who made it again, even
-- when its answer is lost (ruling 1088).
--
-- Marie presses "Generate bracket" for 8 Fighters. The API wrote the phase, then its slots, then one bout
-- per slot, then the id of the bronze slot, each in a call of its own. A call that failed after the slots
-- left a bracket drawn on the page with no bout: nothing to put on the schedule, nothing to score. On a
-- redraw the old bracket was deleted first, in another call, with its times, its pistes and its referees.
-- And two presses at once both read "no bracket" and wrote two: no page could repair that.
--
-- WHAT CHANGES. One function, `generate_bracket(p_tournament, p_replaces, p_discard, p_type,
-- p_match_rules, p_config, p_slots, p_phase, p_actor)`: the delete of the bracket phase it replaces
-- (`p_replaces`, null on a first press), the new phase, its slots, their bouts, the bronze slot's id in the
-- settings and, on a redraw, the history line, in one transaction. The API's Generate Bracket is its one
-- caller. `p_slots` is `[{ round, position, sourceAType, sourceARef, sourceBType, sourceBRef, bout, bronze }]`,
-- in the order of the rows. Who meets whom, which slot has a bout and which one is the bronze match are the
-- API's (`@myclash/rules`): this function holds no rule of a bracket. What the API must have made is refused
-- (P0004) before anything is deleted: no slot at all, no slot with a bout, a type that is no bracket's,
-- settings that are no object, which would replace the bracket by one where nothing is fought; and a slot
-- without one of the eight keys, or with no type for one of its sides: the `source_*` columns take null, so
-- a key misspelt in the API would write slots that nobody feeds.
--
-- THE SAME CALL TWICE (ruling 1088). The connection can drop after the commit and before the API reads the
-- answer: it cannot know whether the bracket was saved. So the API makes the id of the new phase (`p_phase`)
-- and sends the same call again. Under lock 1, before every other answer, the function looks for that phase:
-- it stands for this Tournament, so the first call landed, and the answer is `done` with nothing written. A
-- first call still running holds lock 1: the second waits, then finds its phase. A first call that never
-- landed is written now. That id in another Tournament is no `done`: the insert fails on the key.
--
-- THE HISTORY LINE (ruling 1088). `phase.bracket_regenerated` is written here, by the redraw it tells of, as
-- the fighter merge writes its own (0212): it stands exactly when the redraw does, even when the API stops
-- before it reads the answer. It holds ids and numbers only, so nothing is masked. `p_actor` is who pressed,
-- or null. A line that cannot be written stops the redraw, and nothing changes: that is wanted. A first press
-- replaces nothing and writes no line.
--
-- THE ANSWERS, each given before any change:
--   { answer: 'stale' }          `p_replaces` is no longer this Tournament's bracket phase;
--   { answer: 'exists' }         a bracket phase stands that `p_replaces` does not name;
--   { answer: 'count_changed', fought }  the bouts running, paused or completed are not `p_discard`;
--   { answer: 'done' }           the bracket stands, written by this call or by the same one before it.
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
-- WHAT DOES NOT CHANGE. No table, no column, no data, and the columns each row is written with. The history
-- line has the fields that the API wrote.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- SECURITY INVOKER, search_path pinned, EXECUTE revoked from PUBLIC and, by name, from anon and
-- authenticated (0184), granted to service_role. It writes only tables the web roles cannot write (0247), the
-- history among them.
-- The DO block below proves the posture from the catalog.

create or replace function public.generate_bracket(
  p_tournament  uuid,
  p_replaces    uuid,
  p_discard     integer,
  p_type        text,
  p_match_rules uuid,
  p_config      jsonb,
  p_slots       jsonb,
  p_phase       uuid,
  p_actor       uuid
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
declare
  gone   integer;
  played integer;
  fought integer;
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
                 or jsonb_typeof(s.slot -> 'sourceAType') is distinct from 'string'
                 or jsonb_typeof(s.slot -> 'sourceBType') is distinct from 'string'
                 or jsonb_typeof(s.slot -> 'bout') is distinct from 'boolean'
                 or jsonb_typeof(s.slot -> 'bronze') is distinct from 'boolean') then
    raise exception 'a slot of the bracket misses a key' using errcode = 'P0004';
  end if;
  if not exists (select 1 from jsonb_array_elements(p_slots) as s(slot)
                  where (s.slot ->> 'bout')::boolean) then
    raise exception 'no slot of the bracket has a bout' using errcode = 'P0004';
  end if;

  -- 1. The Tournament.
  perform 1 from public.tournaments t where t.id = p_tournament for no key update;
  if not found then
    raise exception 'Tournament % not found', p_tournament using errcode = 'P0002';
  end if;

  -- The same call sent again: the first one landed, and its answer was lost.
  if exists (select 1 from public.phases where id = p_phase and tournament_id = p_tournament) then
    return jsonb_build_object('answer', 'done');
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
  if p_replaces is not null then
    insert into public.audit_log (actor_user_id, action, entity_type, entity_id, payload_json)
    values (p_actor, 'phase.bracket_regenerated', 'phase', p_replaces::text,
            jsonb_build_object('tournamentId', p_tournament, 'matchCount', gone,
                               'playedMatchCount', played));
  end if;

  insert into public.phases (id, tournament_id, type, sort_order, status, config_json)
  values (p_phase, p_tournament, p_type, 2, 'pending', p_config);

  insert into public.bracket_slots (
    phase_id, round, position, source_a_type, source_a_ref, source_b_type, source_b_ref
  )
  select p_phase, (s.slot ->> 'round')::integer, (s.slot ->> 'position')::integer,
         s.slot ->> 'sourceAType', s.slot ->> 'sourceARef',
         s.slot ->> 'sourceBType', s.slot ->> 'sourceBRef'
    from jsonb_array_elements(p_slots) with ordinality as s(slot, at)
   order by s.at;

  -- A bout for each slot that has one, though nobody is in it yet: the schedule places it before anything
  -- is fought. Its label is the place in the round, which the bout's code is made from (LSW-R16-M1).
  insert into public.matches (
    phase_id, bracket_slot_id, match_rules_id, match_number_label, status, red_score, blue_score
  )
  select p_phase, b.id, p_match_rules, b.position::text, 'scheduled', 0, 0
    from jsonb_array_elements(p_slots) with ordinality as s(slot, at)
    join public.bracket_slots b on b.phase_id = p_phase
     and b.round = (s.slot ->> 'round')::integer and b.position = (s.slot ->> 'position')::integer
   where (s.slot ->> 'bout')::boolean
   order by s.at;

  update public.phases ph
     set config_json = ph.config_json || jsonb_build_object('bronzeSlotId', b.id)
    from jsonb_array_elements(p_slots) as s(slot)
    join public.bracket_slots b on b.phase_id = p_phase
     and b.round = (s.slot ->> 'round')::integer and b.position = (s.slot ->> 'position')::integer
   where ph.id = p_phase and (s.slot ->> 'bronze')::boolean;

  return jsonb_build_object('answer', 'done');
end;
$$;

comment on function public.generate_bracket(uuid, uuid, integer, text, uuid, jsonb, jsonb, uuid, uuid) is
  'Makes a Tournament''s bracket phase with every slot and bout, in place of the phase p_replaces, or nothing: done, stale, exists or count_changed (0351).';

revoke all on function public.generate_bracket(uuid, uuid, integer, text, uuid, jsonb, jsonb, uuid, uuid) from public;
revoke execute on function public.generate_bracket(uuid, uuid, integer, text, uuid, jsonb, jsonb, uuid, uuid)
  from anon, authenticated;
grant execute on function public.generate_bracket(uuid, uuid, integer, text, uuid, jsonb, jsonb, uuid, uuid)
  to service_role;

-- Prove it landed, from the catalog only (it also runs on production: no row is written).
do $$
begin
  if not exists (select 1 from pg_proc p
                  where p.oid = 'public.generate_bracket(uuid, uuid, integer, text, uuid, jsonb, jsonb, uuid, uuid)'::regprocedure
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
