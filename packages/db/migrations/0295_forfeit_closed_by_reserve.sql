-- 0295: seating a reserve closes the forfeit of the Fighter they replace (operator ruling 1215).
--
-- Paul does not show for his round-1 bracket bout. His forfeit is recorded, and Chloé, a reserve,
-- takes his place: the bout is never completed, and she fights it (0032's
-- `replacement_registration_id`).
--
-- THE BUG THIS FIXES. Paul's record stayed live on the bout, and a bout holds one live record
-- (`match_forfeits_one_active_per_match`, 0032). So when Chloé forfeited, or got a black card, the
-- door met Paul's record, answered it as hers, and did nothing: her bout stayed in play. And while
-- it was live, his record spoke for a bout he never fought: the HEMA Ratings file left Chloé's bout
-- out as a walk-over, a Reopen of her result put his score back, a colour swap of a bout she lost
-- by her own forfeit was refused in his name after hers was taken back.
--
-- WHAT CHANGES on `match_forfeits`.
--   1. `replaced_at`: when a reserve took the Fighter's place on the bout. Set, the record is
--      CLOSED: it is no live record of its bout any more. It is NOT voided. It stays the cause of
--      its Fighter's status (`fighter_status_under`, 0246, reads `voided_at` alone): Paul's
--      disqualification, or his forfeit counted toward "disqualify after N", stands. That is why
--      `voided_at` could not say it.
--   2. `match_forfeits_replaced_is_closed`: a record that names its reserve is closed. One way
--      only: the reserve's key is ON DELETE SET NULL, and a record whose reserve's Registration is
--      gone stays closed (the reserve itself could not say it, for that reason).
--   3. `match_forfeits_one_active_per_match` again: one record of a bout neither voided nor closed.
--   4. `swap_exchange_sides` again (0294, word for word but for two parts): a closed record holds
--      no bout, and a best-of series moves whole. Its round wins swap, and each closed round of
--      `rounds_json` (0111) swaps its two scores and the colour of its winner; a round nobody won
--      keeps no winner. Without it, Anna wins round 1 in red, the colours are swapped, round 1
--      still says "red", which is now Marc: he wins round 2 and the series reads 2-0, not 1-1. A
--      round's number and the reason it ended name no side.
--
-- THE ROWS OF BEFORE. Every record that names a reserve is closed, at its last write. A live record
-- of a bout names one Fighter only, so no bout gets a second live record by it.
--
-- WHAT DOES NOT CHANGE. The status rule (0246), the settle (0240), Swiss (0244: a Swiss bout has no
-- bracket slot, so no reserve). RLS: on since 0032 with no rule since 0238 (no web role reads or
-- writes the table); a column adds nothing to it. No grant.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- `swap_exchange_sides` as 0294: SECURITY INVOKER, search_path pinned, all three grant statements.

alter table public.match_forfeits
  add column if not exists replaced_at timestamptz;

comment on column public.match_forfeits.replaced_at is
  'When a reserve took the Fighter''s place on the bout (ruling 1215). Set, the record is closed: not the live record of its bout, still a cause of its Fighter''s status.';

update public.match_forfeits
   set replaced_at = updated_at
 where replacement_registration_id is not null
   and replaced_at is null;

-- The rows just written have no deferred check waiting (no key column changed), so the table takes
-- its constraint in the same transaction.
alter table public.match_forfeits
  drop constraint if exists match_forfeits_replaced_is_closed;
alter table public.match_forfeits
  add constraint match_forfeits_replaced_is_closed
    check (replacement_registration_id is null or replaced_at is not null);

drop index if exists public.match_forfeits_one_active_per_match;
create unique index if not exists match_forfeits_one_active_per_match
  on public.match_forfeits (match_id)
  where voided_at is null and replaced_at is null;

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
         blue_score_delta    = red_score_delta
   where match_id = p_match_id;

  return v_match;
end;
$$;

comment on function public.swap_exchange_sides(uuid) is
  'Swaps a bout''s two sides, its stored score, its closed rounds, and every hit''s colour and points, in one call (0294, 0295).';

revoke all on function public.swap_exchange_sides(uuid)
  from public;

-- Named explicitly: the image grants EXECUTE to these two by name, and a role-specific grant
-- survives a revoke aimed at PUBLIC (see 0184).
revoke execute on function public.swap_exchange_sides(uuid)
  from anon, authenticated;

grant execute on function public.swap_exchange_sides(uuid)
  to service_role;

-- Prove it landed, from the catalog (it also runs on production: no row is written).
do $$
declare
  def text;
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'match_forfeits'
                    and column_name = 'replaced_at' and is_nullable = 'YES'
                    and column_default is null) then
    raise exception '0295: match_forfeits.replaced_at is missing, NOT NULL or has a default';
  end if;

  select pg_get_constraintdef(oid) into def from pg_constraint
   where conrelid = 'public.match_forfeits'::regclass
     and conname = 'match_forfeits_replaced_is_closed';
  if def is distinct from
     'CHECK (((replacement_registration_id IS NULL) OR (replaced_at IS NOT NULL)))' then
    raise exception '0295: match_forfeits_replaced_is_closed is %', def;
  end if;

  select pg_get_indexdef(i.indexrelid) into def
    from pg_index i join pg_class ic on ic.oid = i.indexrelid
   where i.indrelid = 'public.match_forfeits'::regclass
     and ic.relname = 'match_forfeits_one_active_per_match';
  if def is distinct from
     'CREATE UNIQUE INDEX match_forfeits_one_active_per_match ON public.match_forfeits USING btree (match_id) WHERE ((voided_at IS NULL) AND (replaced_at IS NULL))' then
    raise exception '0295: match_forfeits_one_active_per_match is %', def;
  end if;

  if exists (select 1 from public.match_forfeits
              where replacement_registration_id is not null and replaced_at is null) then
    raise exception '0295: a record that names its reserve is not closed';
  end if;

  if not (select relrowsecurity from pg_class where oid = 'public.match_forfeits'::regclass)
     or exists (select 1 from pg_policies
                 where schemaname = 'public' and tablename = 'match_forfeits') then
    raise exception '0295: match_forfeits has RLS off, or a rule';
  end if;

  if not exists (select 1 from pg_proc p
                  where p.oid = 'public.swap_exchange_sides(uuid)'::regprocedure
                    and p.provolatile = 'v'
                    and not p.prosecdef
                    and p.proconfig = array['search_path=public, pg_catalog']
                    and not has_function_privilege('anon', p.oid, 'execute')
                    and not has_function_privilege('authenticated', p.oid, 'execute')
                    and has_function_privilege('service_role', p.oid, 'execute')) then
    raise exception '0295: swap_exchange_sides is not VOLATILE, not SECURITY INVOKER, has no pinned search_path, or is open to a web role';
  end if;
end
$$;

notify pgrst, 'reload schema';
