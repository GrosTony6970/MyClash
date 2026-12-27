-- 0358: the final and the bronze match of a bracket say so (ruling 44, built on 2026-12-27).
--
-- Marie sets the Finals to best of 3 and 180 seconds. The gold bout was fought under the bracket's rules,
-- one round, and its referee was paid as for any bracket bout. A bout is known as a medal bout by its label
-- (`isMedalMatchLabel`: F, BRONZE), and `generate_bracket` labelled every bout with its place in the
-- round: the final was "1".
--
-- WHAT CHANGES, in `generate_bracket` alone (0351). Each slot of `p_slots` brings one key more, `label`,
-- and its bout is written with it. Which bout decides a medal is the API's (`bracketBoutLabel`), like every
-- rule of a bracket. A slot without the key, or with no text in it, is refused (P0004) before anything is
-- deleted. The API that sends the key lands with it.
--
-- WHAT DOES NOT CHANGE. The signature, the locks, the answers, the history line, the grants: the header of
-- 0351. No table, no column, no data: a bracket that stands keeps its labels until it is made again.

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
                                        'sourceBType', 'sourceBRef', 'bout', 'bronze', 'label']
                 or jsonb_typeof(s.slot -> 'sourceAType') is distinct from 'string'
                 or jsonb_typeof(s.slot -> 'sourceBType') is distinct from 'string'
                 or jsonb_typeof(s.slot -> 'bout') is distinct from 'boolean'
                 or jsonb_typeof(s.slot -> 'bronze') is distinct from 'boolean'
                 or jsonb_typeof(s.slot -> 'label') is distinct from 'string') then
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
  -- is fought. Its label is the API's: F for the final, BRONZE for the bronze match, else the place in the
  -- round. The bout's code is made from it (LSW-B-R16-M1, LSW-B-F-M1).
  insert into public.matches (
    phase_id, bracket_slot_id, match_rules_id, match_number_label, status, red_score, blue_score
  )
  select p_phase, b.id, p_match_rules, s.slot ->> 'label', 'scheduled', 0, 0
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
  'Makes a Tournament''s bracket phase with every slot and bout, in place of the phase p_replaces, or nothing: done, stale, exists or count_changed (0351, 0358).';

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
    raise exception '0358: generate_bracket is not VOLATILE SECURITY INVOKER with a pinned search_path, or is open to a web role';
  end if;
end
$$;

notify pgrst, 'reload schema';
