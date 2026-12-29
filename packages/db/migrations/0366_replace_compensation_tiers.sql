-- 0366: the tiers of a pay plan are saved in one write.
--
-- THE STORY. Anna and Ben both have the pay plan open. Anna saves "0 points: 0 €, 10 points: 10 €", and at
-- the same moment Ben saves "0 points: 5 €, 20 points: 20 €". The API wrote the new tiers in one call, then
-- deleted the others in a second one. The four calls crossed: the plan kept some tiers of Anna's and some of
-- Ben's, or lost a tier that both had, and the referees of every Event with that plan were owed amounts that
-- nobody had typed.
--
-- WHAT CHANGES. One function, no table and no row. `replace_compensation_tiers(p_plan_id, p_tiers)` takes the
-- plan's tiers off and puts `[{min_tokens, max_tokens, amount}]` in, in one transaction: a tier that a
-- constraint refuses brings the old ones back. It answers true, or false when the plan is gone (deleted since
-- the API read it): nothing is written then. The plan of a tier is the PARAMETER, never a field of the list.
--
-- THE RACE. The plan's row is locked first, so a second save waits for the first one to commit; its delete
-- then sees the tiers the first one wrote, and the last save stands alone. A delete of the plan waits too.
-- `for no key update`, not `for update` (as 0343): an Event that takes the plan does not wait for a save.
--
-- WHAT DOES NOT CHANGE. The table, its key (one tier per minimum), its rules and its grants, and what a total
-- earns: the highest tier that it reaches, so a total between two tiers earns the lower one (`plan-rows.ts`).
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- As 0343: SECURITY INVOKER, search_path pinned, closed to PUBLIC and to the two web roles by name (0184),
-- granted to the service role, the API's.

create or replace function public.replace_compensation_tiers(
  p_plan_id uuid,
  p_tiers   jsonb
)
returns boolean
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
begin
  perform 1 from public.referee_compensation_plans where id = p_plan_id for no key update;
  if not found then
    return false;
  end if;

  delete from public.referee_compensation_tiers where plan_id = p_plan_id;

  insert into public.referee_compensation_tiers (plan_id, min_tokens, max_tokens, amount)
  select
    p_plan_id,
    (t.tier ->> 'min_tokens')::numeric,
    (t.tier ->> 'max_tokens')::numeric,
    (t.tier ->> 'amount')::numeric
  from jsonb_array_elements(coalesce(p_tiers, '[]'::jsonb)) as t(tier);

  return true;
end;
$$;

comment on function public.replace_compensation_tiers(uuid, jsonb) is
  'The tiers of a pay plan are p_tiers and no other, in one transaction, under the plan''s row lock; false when the plan is gone (0366).';

revoke all on function public.replace_compensation_tiers(uuid, jsonb) from public;
-- Named explicitly: the image grants EXECUTE to these two by name (see 0184).
revoke execute on function public.replace_compensation_tiers(uuid, jsonb) from anon, authenticated;
grant execute on function public.replace_compensation_tiers(uuid, jsonb) to service_role;

-- Prove it landed, from the catalog only (it also runs on production: no row is written).
do $$
begin
  if not exists (
    select 1 from pg_proc p
     where p.oid = to_regprocedure('public.replace_compensation_tiers(uuid, jsonb)')
       and p.provolatile = 'v'
       and not p.prosecdef
       and p.proconfig = array['search_path=public, pg_catalog']
       and not has_function_privilege('anon', p.oid, 'execute')
       and not has_function_privilege('authenticated', p.oid, 'execute')
       and has_function_privilege('service_role', p.oid, 'execute')) then
    raise exception '0366: replace_compensation_tiers is missing, is not VOLATILE or SECURITY INVOKER, has no pinned search_path, or is open to a web role';
  end if;
end
$$;

notify pgrst, 'reload schema';
