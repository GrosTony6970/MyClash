-- 0294: one call swaps a bout's colours, its hits and their points (operator ruling 1193).
--
-- The organiser, or the pad's corrections drawer, swaps the two colours of a bout: the Fighter in
-- red moves to blue, and her opponent to red. Every hit must move with its Fighter, or the score
-- sits on the wrong one.
--
-- THE BUG THIS FIXES (`a2d248881`, 2026-06-04). The API swapped the sides of the bout with one
-- write, then flipped each hit's colour with an UPSERT of partial rows `{id, first_striker_color}`.
-- Postgres checks the NOT NULL columns of the row it would insert (`client_uuid`, `match_id`, …)
-- before it looks for the conflict, so the upsert failed on every bout with a hit. The first write
-- was not undone: the two Fighters had changed colour and the hits had not. The bout was left
-- half-swapped, its score on the wrong Fighter, and a recompute from the hits kept it there. The
-- swap also never moved `red_score_delta` and `blue_score_delta`, which the Fighter statistics
-- read by side (0189).
--
-- WHAT CHANGES. `swap_exchange_sides(p_match_id)`. One call is one transaction. It:
--   1. swaps the bout's two sides: the Registrations, the teams (0282), and the stored score, so
--      the row is whole even before the API's recompute writes the score again from the hits;
--   2. swaps every hit of the bout, voided or not: `first_striker_color` red and blue (a hit with
--      no colour keeps none), and `red_score_delta` with `blue_score_delta`;
--   3. returns the bout's row as it now stands.
-- It refuses, each time with P0001, a message that starts with the reason and a colon, and a JSON
-- object in DETAIL, and then changes nothing:
--   match_not_found:        the bout is gone, as `.single()` refused it before     {"matchId"}
--   match_held_by_forfeit:  a live forfeit record holds the bout (ruling 322)      {"matchId"}
-- A bout is held when its row says a record ended it (`completed`, `end_reason` one of
-- `black_card`, `forfeit`, `override`) and a record of it is not voided: the API's own question
-- (`endedByForfeitRecord` and `heldByLiveRecord`; the API asks it before the call too, and
-- `matches.swap-colours.test.ts` keeps the two lists of end reasons equal). It is asked again here,
-- once the bout's row is locked by the swap's own update, so a forfeit whose record and row were
-- both written between the API's question and the call is seen. A forfeit whose row is written
-- after the swap is not: the row does not say it yet. The API answers it as its own question.
-- Calling it twice gives back the bout it started from.
--
-- WHAT DOES NOT CHANGE. No table, no column, no rule. Cards and protests name their side, not its
-- colour, so they follow it. A best-of series keeps `red_round_wins`, `blue_round_wins` and the
-- closed rounds of `rounds_json` as they were, as before this function; 0295 swaps them too.
--
-- THE RACE. A pad's hit can land while the swap runs. The exchange update takes its own snapshot
-- (READ COMMITTED): a hit committed before it is swapped with the others, which is right, since the
-- pad sent it against the old colours. A hit the pad sends after the swap, against colours it has
-- not yet re-read, is not swapped; that was already so (the pad that asks re-reads the bout).
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- As 0291: SECURITY INVOKER, search_path pinned, and all three grant statements. The API calls it
-- only through the service-role client; no web role writes (hard rule 4). The Supabase image grants
-- EXECUTE to anon and authenticated BY NAME on every new function, so a revoke aimed at PUBLIC
-- leaves them able to call it (0184); they are revoked by name. `create or replace` and the grants
-- re-run cleanly; a later migration may replace the body under the same signature.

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
         blue_score           = red_score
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
                    and f.voided_at is null) then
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
         blue_score_delta    = red_score_delta
   where match_id = p_match_id;

  return v_match;
end;
$$;

comment on function public.swap_exchange_sides(uuid) is
  'Swaps a bout''s two sides, its stored score, and every hit''s colour and points, in one call (0294).';

revoke all on function public.swap_exchange_sides(uuid)
  from public;

-- Named explicitly: the image grants EXECUTE to these two by name, and a role-specific grant
-- survives a revoke aimed at PUBLIC (see 0184).
revoke execute on function public.swap_exchange_sides(uuid)
  from anon, authenticated;

grant execute on function public.swap_exchange_sides(uuid)
  to service_role;

-- Prove it landed, from the catalog only (it also runs on production: no row is written). The
-- function once, VOLATILE, SECURITY INVOKER, its search_path pinned, closed to the web roles and
-- open to service_role.
do $$
begin
  if not exists (select 1 from pg_proc p
                  where p.oid = 'public.swap_exchange_sides(uuid)'::regprocedure
                    and p.provolatile = 'v'
                    and not p.prosecdef
                    and p.proconfig = array['search_path=public, pg_catalog']
                    and not has_function_privilege('anon', p.oid, 'execute')
                    and not has_function_privilege('authenticated', p.oid, 'execute')
                    and has_function_privilege('service_role', p.oid, 'execute')) then
    raise exception '0294: swap_exchange_sides is not VOLATILE, not SECURITY INVOKER, has no pinned search_path, or is open to a web role';
  end if;
  if (select count(*) from pg_proc p
       where p.pronamespace = 'public'::regnamespace and p.proname = 'swap_exchange_sides') <> 1 then
    raise exception '0294: swap_exchange_sides has more than one signature';
  end if;
end
$$;

notify pgrst, 'reload schema';
