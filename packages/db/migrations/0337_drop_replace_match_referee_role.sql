-- 0337: `replace_match_referee_role` (0194, 0207) goes: nothing calls it any more (slice S8, ruling
-- 1064).
--
-- It wrote one role on a set of Matches, bout rows only: the Pool's own row of the role stayed beside
-- them, and clearing one bout of a Pool gave the bout back to the Pool's holder. Every door that
-- writes a role goes through `write_referee_role` (0336) now, which treats the two shapes of a duty as
-- one crew.
--
-- WHAT DOES NOT CHANGE. No table, no row, no other function.

drop function if exists public.replace_match_referee_role(uuid, text, uuid, uuid[], jsonb);

-- Prove it landed: no version of it is left, whatever its arguments.
do $$
begin
  if exists (select 1
               from pg_proc p
               join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname = 'replace_match_referee_role') then
    raise exception '0337: a version of replace_match_referee_role is still there';
  end if;
end
$$;

notify pgrst, 'reload schema';
