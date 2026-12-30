-- 0373: a club ruleset can say its Pool bouts have no draws.
--
-- "Wessex League (wins only)" has no draw: the settings that record one are refused. A club's copy of
-- it could not say so, and accepted them again (operator, 2026-12-30).
--
-- `has_pool_draws` is on the row and on each published version: a Tournament pinned to a version reads
-- that version's. True by default, what every stored ruleset does today. The one built-in with no draws
-- says so on its catalogue row too; its engine is what answers for its Tournaments.
--
-- No new table and no new policy: only the API's service role writes either table (0225).

alter table custom_rulesets
  add column if not exists has_pool_draws boolean not null default true;
alter table custom_ruleset_versions
  add column if not exists has_pool_draws boolean not null default true;

update custom_rulesets
   set has_pool_draws = false
 where code = 'Wessex_League_Wins' and is_system;
