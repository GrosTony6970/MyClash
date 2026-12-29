-- 0371: the penalties of a card ruleset are saved in one write, and its groups keep their names.
--
-- THE STORY. Anna edits her club's card ruleset, 28 penalties, and gives two of them the same Ref. The API
-- deleted the 28 rows in one call, then the insert of the new ones was refused in a second call: the list was
-- empty, and nothing said so. She had also typed "Safety" beside Group 2; the form never sent it.
--
-- WHAT CHANGES. One function: `replace_penalty_ruleset_entries(p_ruleset_id, p_entries)` takes the ruleset's
-- penalties off and puts `[{group_number, ref_number, short_name, description, sanctions, sort_order}]` in, in
-- one transaction: a penalty that a constraint refuses brings the old ones back. It answers true, or false when
-- the ruleset is gone. And one column, `group_names`, on the ruleset and on its published versions: an object of
-- names by group number, `{"2": "Safety"}`. A group with no name has no key.
--
-- THE RACE. The ruleset's row is locked first, so a second save waits for the first one to commit, and the last
-- save stands alone (as 0366). `for no key update`, not `for update`: a Tournament that pins the ruleset does
-- not wait for a save.
--
-- WHAT DOES NOT CHANGE. A name is a word for the reader, as `short_name` is: it moves no card and no score, so
-- the content hash and the lineage lamp do not read it. The tables' keys, rules and policies stay.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- As 0366: SECURITY INVOKER, search_path pinned, closed to PUBLIC and to the two web roles by name (0184),
-- granted to the service role, the API's.

alter table public.penalty_rulesets
  add column if not exists group_names jsonb not null default '{}'::jsonb
    constraint penalty_rulesets_group_names_object check (jsonb_typeof(group_names) = 'object');

alter table public.penalty_ruleset_versions
  add column if not exists group_names jsonb not null default '{}'::jsonb
    constraint penalty_ruleset_versions_group_names_object check (jsonb_typeof(group_names) = 'object');

create or replace function public.replace_penalty_ruleset_entries(
  p_ruleset_id uuid,
  p_entries    jsonb
)
returns boolean
language plpgsql
volatile
security invoker
set search_path = public, pg_catalog
as $$
begin
  perform 1 from public.penalty_rulesets where id = p_ruleset_id for no key update;
  if not found then
    return false;
  end if;

  delete from public.penalty_ruleset_entries where ruleset_id = p_ruleset_id;

  insert into public.penalty_ruleset_entries
    (ruleset_id, group_number, ref_number, short_name, description, sanctions, sort_order)
  select
    p_ruleset_id,
    (e.entry ->> 'group_number')::integer,
    e.entry ->> 'ref_number',
    e.entry ->> 'short_name',
    e.entry ->> 'description',
    e.entry -> 'sanctions',
    (e.entry ->> 'sort_order')::integer
  from jsonb_array_elements(coalesce(p_entries, '[]'::jsonb)) as e(entry);

  return true;
end;
$$;

comment on function public.replace_penalty_ruleset_entries(uuid, jsonb) is
  'The penalties of a card ruleset are p_entries and no other, in one transaction, under the ruleset''s row lock; false when the ruleset is gone (0371).';

revoke all on function public.replace_penalty_ruleset_entries(uuid, jsonb) from public;
-- Named explicitly: the image grants EXECUTE to these two by name (see 0184).
revoke execute on function public.replace_penalty_ruleset_entries(uuid, jsonb) from anon, authenticated;
grant execute on function public.replace_penalty_ruleset_entries(uuid, jsonb) to service_role;

-- Prove it landed, from the catalog only (it also runs on production: no row is written).
do $$
begin
  if not exists (
    select 1 from pg_proc p
     where p.oid = to_regprocedure('public.replace_penalty_ruleset_entries(uuid, jsonb)')
       and p.provolatile = 'v'
       and not p.prosecdef
       and p.proconfig = array['search_path=public, pg_catalog']
       and not has_function_privilege('anon', p.oid, 'execute')
       and not has_function_privilege('authenticated', p.oid, 'execute')
       and has_function_privilege('service_role', p.oid, 'execute')) then
    raise exception '0371: replace_penalty_ruleset_entries is missing, is not VOLATILE or SECURITY INVOKER, has no pinned search_path, or is open to a web role';
  end if;
end
$$;

notify pgrst, 'reload schema';
