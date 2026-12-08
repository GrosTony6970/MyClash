-- ─────────────────────────────────────────────────────────────────────────────
-- 0303 — `vw_tournament_query_matches` carries each bout's round wins (team Tournaments, slice 6b;
-- the plan's Call 43).
--
-- A team bout fought as a series of duels prints its duels won, not the score of its last duel.
-- A duel's close derives each side's duels won into `matches.red_round_wins` and
-- `matches.blue_round_wins` (a best-of's rounds won, the same columns). Web-admin's Matches tab of
-- a Pool reads the view (`listPoolsWithMatches`, `phases.service.ts`), which has no round-win
-- column, so the tab could not print them. A second read of `matches` for two columns would be a
-- second owner of the tab's rows; the view gains them instead.
--
-- WHAT CHANGES.
--   Two columns appended AT THE END, because CREATE OR REPLACE cannot add a column in the middle
--   (0193's rule): `red_round_wins` and `blue_round_wins`, as `matches` holds them.
--   Definition otherwise identical to 0284.
--
-- WHAT DOES NOT CHANGE. No column is renamed, retyped or moved; every reader's select stays valid.
-- No row is written. The view still says nothing of a bout's copy: whether a bout runs duels is
-- read from its own `match_rules`, by the API, never through the view.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- CREATE OR REPLACE replaces a view's options with the list it gives: 0193 lost 0184's
-- `security_invoker = on` that way, and 0202 put it back. So this statement carries it in its own
-- `WITH (...)`, and the view keeps running as its caller under RLS. A replace keeps the grants
-- (0202:8): 0184's REVOKE from anon and authenticated stands, and is repeated below so this file
-- alone states the view's posture. No GRANT. Every reader goes through the API's service-role
-- client. `scripts/lib/db-rules.mjs` `viewsMissingSecurityInvoker` reads this file in order, and
-- check 25 of the RLS probe (`team-view-probe.mjs`) reads the view's options and a team bout's
-- names and round wins back from a real database. The DO block below proves the two columns, the
-- option and the closed grants from the catalog at migrate time.
-- ─────────────────────────────────────────────────────────────────────────────

CREATE OR REPLACE VIEW vw_tournament_query_matches WITH (security_invoker = on) AS
SELECT
  t.id AS tournament_id,
  t.event_id,
  m.id AS match_id,
  ph.id AS phase_id,
  ph.type AS phase_type,
  po.id AS pool_id,
  po.name AS pool_name,
  bs.round AS bracket_round,
  bs.position AS bracket_position,
  l.id AS lice_id,
  l.name AS lice_name,
  l.sort_order + 1 AS lice_number,
  m.red_registration_id,
  m.blue_registration_id,
  COALESCE(rt.name, trim(rp.given_name || ' ' || rp.family_name)) AS red_name,
  COALESCE(bt.name, trim(bp.given_name || ' ' || bp.family_name)) AS blue_name,
  rc.name AS red_club,
  bc.name AS blue_club,
  m.scheduled_at,
  m.started_at,
  m.ended_at,
  m.duration_active_ms,
  m.duration_total_ms,
  m.red_score,
  m.blue_score,
  m.winner_registration_id,
  m.status,
  m.match_number_label,
  sr.round_number AS swiss_round,
  m.end_reason,
  m.red_team_id,
  m.blue_team_id,
  m.winner_team_id,
  rt.color AS red_team_color,
  bt.color AS blue_team_color,
  m.red_round_wins,
  m.blue_round_wins
FROM matches m
JOIN phases ph ON ph.id = m.phase_id
JOIN tournaments t ON t.id = ph.tournament_id
LEFT JOIN pools po ON po.id = m.pool_id
LEFT JOIN bracket_slots bs ON bs.id = m.bracket_slot_id
LEFT JOIN swiss_rounds sr ON sr.id = m.swiss_round_id
LEFT JOIN lices l ON l.id = m.lice_id
LEFT JOIN registrations rr ON rr.id = m.red_registration_id
LEFT JOIN persons rp ON rp.id = rr.person_id
LEFT JOIN clubs rc ON rc.id = rp.club_id
LEFT JOIN registrations br ON br.id = m.blue_registration_id
LEFT JOIN persons bp ON bp.id = br.person_id
LEFT JOIN clubs bc ON bc.id = bp.club_id
LEFT JOIN teams rt ON rt.id = m.red_team_id
LEFT JOIN teams bt ON bt.id = m.blue_team_id;

REVOKE ALL ON vw_tournament_query_matches FROM anon, authenticated;

do $$
declare
  view_oid constant oid := 'public.vw_tournament_query_matches'::regclass;
  columns text[];
  n integer;
begin
  select array_agg(a.attname::text order by a.attnum) into columns
    from pg_attribute a
   where a.attrelid = view_oid and a.attnum > 0 and not a.attisdropped;
  n := array_length(columns, 1);
  if columns[n - 1:n] is distinct from array['red_round_wins', 'blue_round_wins'] then
    raise exception '0303: the view does not end with red_round_wins, blue_round_wins (%)',
      columns[n - 1:n];
  end if;

  if not exists (select 1 from pg_class c
                  where c.oid = view_oid and 'security_invoker=on' = any(c.reloptions)) then
    raise exception '0303: vw_tournament_query_matches runs as its owner (security_invoker is off)';
  end if;

  -- Any column: a grant of one column reads too, and has_table_privilege does not see it.
  if has_any_column_privilege('anon', view_oid, 'select')
     or has_any_column_privilege('authenticated', view_oid, 'select') then
    raise exception '0303: vw_tournament_query_matches is readable by a web role';
  end if;
end
$$;

notify pgrst, 'reload schema';
