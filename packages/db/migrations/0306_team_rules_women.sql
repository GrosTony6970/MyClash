-- 0306: an acceptance may name the women rule (team Tournaments, slice 7b "women"; rulings 1224,
-- 1220; the slice plan's Calls 46, 54 and 34).
--
-- Marc's Tournament holds the rule "women on the seats, at least 1". Nantes names three men and
-- breaks it; Marc presses "Save and accept". The roster write stores the acceptance with the kind
-- `women`, and 0304's kind check, which holds the six kinds of 7a only, would refuse it (23514).
--
-- WHAT CHANGES.
--   1. `team_rule_exceptions_kind_known` is dropped and added again with `women` between the Club
--      rules and the rating rules, the order of `TEAM_RULE_KINDS` (`@myclash/types/team-rules`).
--      `kinds-sql-parity.test.ts` holds the last definition of this check equal to the API's
--      widest acceptable kinds (`acceptableKindsFor(true)`): the kind and this check move in one
--      commit.
--
-- WHAT DOES NOT CHANGE. No table, column, rule, grant, publication or function: the table stays
-- closed as 0304 left it (RLS on, no rule). Every stored row holds a kind of the old list, which
-- the new list keeps, so the check validates every row. No `notify pgrst`: a CHECK changes no
-- shape PostgREST caches.
--
-- THE RACE. Migrations run while the old API is still up. The old API never writes `women`, and
-- every kind it writes stays allowed: no write of the old API fails here. The drop and the add take
-- the table's lock for the length of this file (a few rows to check).

alter table public.team_rule_exceptions drop constraint team_rule_exceptions_kind_known, add constraint team_rule_exceptions_kind_known check (kind in ('size', 'reserves', 'club_same', 'club_mixed', 'women', 'member_rating', 'team_rating_total'));

-- The proof: it runs on every database, production included, and writes no row.
do $$
declare
  wrong text;
begin
  select string_agg(r.name || ' is ' || coalesce(
           (select pg_get_constraintdef(c.oid) from pg_constraint c
             where c.conrelid = r.tbl::regclass and c.conname = r.name),
           'missing'), '; ') into wrong
    from (values
      ('public.team_rule_exceptions', 'team_rule_exceptions_kind_known',
       'CHECK ((kind = ANY (ARRAY[''size''::text, ''reserves''::text, ''club_same''::text, ''club_mixed''::text, ''women''::text, ''member_rating''::text, ''team_rating_total''::text])))')
    ) as r(tbl, name, def)
   where (select pg_get_constraintdef(c.oid) from pg_constraint c
           where c.conrelid = r.tbl::regclass and c.conname = r.name)
         is distinct from r.def;
  if wrong is not null then
    raise exception '0306: a constraint is not as written: %', wrong;
  end if;
end
$$;
