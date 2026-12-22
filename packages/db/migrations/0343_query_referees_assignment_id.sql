-- 0343: the referees view of the query tools carries the id of each assignment.
--
-- Ann asks "how many duties has Marc?" in an Event of 1100 referee assignments. The API reads
-- `vw_tournament_query_referees`, PostgREST stops at 1000 rows and says nothing, and the answer is short.
-- A read of every row goes page after page after the last key it got, and no column of this view is
-- unique: a person has many rows, and so has a Pool. The assignment's own id is.
--
-- WHAT CHANGES. The view of 0063 gains one column, last: `assignment_id` (`referee_assignments.id`).
--
-- WHAT DOES NOT CHANGE. The other columns, their order and the joins. The one reader of the view is the
-- API (`tournament-query.tools.service.ts`), as the service role. The id is a key of the read: no answer
-- shows it.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- CREATE OR REPLACE VIEW without `WITH (security_invoker = on)` drops the option in silence, as 0193 did
-- (0202): it is said here. A replace keeps 0184's revokes; they are said again, and both locks are
-- proven below from the catalog.

CREATE OR REPLACE VIEW vw_tournament_query_referees WITH (security_invoker = on) AS
SELECT
  COALESCE(t_pool.id, t_match.id) AS tournament_id,
  ra.event_id,
  ra.person_id,
  trim(COALESCE(gp.given_name, '') || ' ' || COALESCE(gp.family_name, '')) AS judge_name,
  ra.pool_id,
  pool.name AS pool_name,
  ra.match_id,
  ra.role,
  ra.status,
  ra.id AS assignment_id
FROM referee_assignments ra
LEFT JOIN global_persons gp ON gp.id = ra.person_id
LEFT JOIN pools pool ON pool.id = ra.pool_id
LEFT JOIN phases ph_pool ON ph_pool.id = pool.phase_id
LEFT JOIN tournaments t_pool ON t_pool.id = ph_pool.tournament_id
LEFT JOIN matches match ON match.id = ra.match_id
LEFT JOIN phases ph_match ON ph_match.id = match.phase_id
LEFT JOIN tournaments t_match ON t_match.id = ph_match.tournament_id;

REVOKE ALL ON vw_tournament_query_referees FROM anon, authenticated;

do $$
declare
  view_oid constant oid := 'public.vw_tournament_query_referees'::regclass;
begin
  if not exists (select 1 from pg_class c
                  where c.oid = view_oid and 'security_invoker=on' = any(c.reloptions)) then
    raise exception '0343: vw_tournament_query_referees runs as its owner (security_invoker is off)';
  end if;

  -- Any column: a grant of one column reads too, and has_table_privilege does not see it.
  if has_any_column_privilege('anon', view_oid, 'select')
     or has_any_column_privilege('authenticated', view_oid, 'select') then
    raise exception '0343: vw_tournament_query_referees is readable by a web role';
  end if;
end
$$;

notify pgrst, 'reload schema';
