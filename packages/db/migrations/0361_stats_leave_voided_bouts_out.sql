-- ─────────────────────────────────────────────────────────────────────────────
-- 0361 — a voided bout is in no exchange statistic of a Tournament.
--
-- THE DEFECT. The organiser voids a bout fought by the wrong Fighters. The Tournament's statistics
-- page stops counting the bout (`countMatches` leaves voided bouts out), but its blows, doubles and
-- points stay in every figure: the three functions below look at `exchanges.voided` only.
--
-- WHAT CHANGES. The `exchange_data` CTE of each function also asks `m.status <> 'voided'`.
-- Signatures and bodies are otherwise those of 0189 (`fighter_exchange_stats`), 0285
-- (`fighter_blow_value_stats`) and 0135 (`tournament_target_value_stats`), copied unchanged.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- LANGUAGE sql STABLE, SECURITY INVOKER (the default), as before; CREATE OR REPLACE keeps the
-- grants. No table, no row is written.

CREATE OR REPLACE FUNCTION fighter_exchange_stats(p_tournament_id UUID)
RETURNS TABLE (
  registration_id UUID,
  person_id UUID,
  given_name TEXT,
  family_name TEXT,
  club_name TEXT,
  doubles BIGINT,
  blows_given BIGINT,
  blows_received BIGINT,
  afterblows_received_total BIGINT,
  points_given BIGINT,
  points_received BIGINT,
  total_exchanges BIGINT,
  hit_ratio NUMERIC,
  point_ratio NUMERIC
)
LANGUAGE sql STABLE
AS $$
  WITH exchange_data AS (
    SELECT
      e.type,
      e.first_striker_color,
      e.red_score_delta,
      e.blue_score_delta,
      m.red_registration_id,
      m.blue_registration_id,
      CASE
        WHEN e.first_striker_color = 'red'  THEN m.red_registration_id
        WHEN e.first_striker_color = 'blue' THEN m.blue_registration_id
      END AS attacker_reg_id,
      CASE
        WHEN e.first_striker_color = 'red'  THEN m.blue_registration_id
        WHEN e.first_striker_color = 'blue' THEN m.red_registration_id
      END AS defender_reg_id
    FROM exchanges e
    JOIN matches m  ON m.id  = e.match_id
    JOIN phases  ph ON ph.id = m.phase_id
    WHERE ph.tournament_id = p_tournament_id
      AND e.voided = false
      -- A voided bout never took place: neither did its exchanges.
      AND m.status <> 'voided'
  ),
  per_registration AS (
    SELECT
      reg_id,

      COUNT(*) FILTER (WHERE type = 'double') AS doubles,

      -- ── Points (scoring-based, mode-aware) ──────────────────────────────────
      -- The stored per-exchange deltas already net the afterblow mode for every
      -- type (clean, afterblow deductive/full, double=0). own delta = given,
      -- opponent delta = received.
      COALESCE(SUM(CASE WHEN reg_id = red_registration_id THEN red_score_delta  ELSE blue_score_delta END), 0) AS points_given,
      COALESCE(SUM(CASE WHEN reg_id = red_registration_id THEN blue_score_delta ELSE red_score_delta  END), 0) AS points_received,

      -- ── Blow counts (mode-independent, value-independent) ────────────────────
      COUNT(*) FILTER (WHERE type IN ('clean', 'afterblow') AND attacker_reg_id = reg_id) AS blows_given,
      COUNT(*) FILTER (WHERE type = 'clean'     AND defender_reg_id = reg_id) AS clean_received,
      COUNT(*) FILTER (WHERE type = 'afterblow' AND defender_reg_id = reg_id) AS afterblows_received_total

    FROM exchange_data
    CROSS JOIN LATERAL (
      VALUES (red_registration_id), (blue_registration_id)
    ) AS regs(reg_id)
    GROUP BY reg_id
  )
  SELECT
    pr.reg_id           AS registration_id,
    r.person_id,
    p.given_name::text  AS given_name,     -- ::text guards against varchar→text structure mismatch
    p.family_name::text AS family_name,
    c.name::text        AS club_name,
    pr.doubles,
    pr.blows_given,
    (pr.clean_received + pr.afterblows_received_total) AS blows_received,
    pr.afterblows_received_total,
    pr.points_given,
    pr.points_received,
    -- Value-independent total: all blows given + all blows received + doubles.
    (pr.blows_given + pr.clean_received + pr.afterblows_received_total + pr.doubles) AS total_exchanges,
    ROUND(pr.blows_given::numeric / NULLIF(pr.clean_received + pr.afterblows_received_total, 0), 3) AS hit_ratio,
    ROUND(pr.points_given::numeric / NULLIF(pr.points_received, 0), 3) AS point_ratio
  FROM per_registration pr
  JOIN registrations r ON r.id = pr.reg_id
  JOIN persons       p ON p.id = r.person_id
  LEFT JOIN clubs    c ON c.id = p.club_id
  ORDER BY hit_ratio DESC NULLS LAST;
$$;

CREATE OR REPLACE FUNCTION fighter_blow_value_stats(p_tournament_id UUID)
RETURNS TABLE (
  registration_id   UUID,
  point_value       INTEGER,
  hits_given        BIGINT,
  afterblow_given   BIGINT,
  hits_received     BIGINT,
  afterblow_received BIGINT
)
LANGUAGE sql STABLE
AS $$
  WITH exchange_data AS (
    SELECT
      e.type,
      e.first_strike_value,
      m.red_registration_id,
      m.blue_registration_id,
      -- Attacker = first striker; defender = the other fighter.
      CASE
        WHEN e.first_striker_color = 'red'  THEN m.red_registration_id
        WHEN e.first_striker_color = 'blue' THEN m.blue_registration_id
      END AS attacker_reg_id,
      CASE
        WHEN e.first_striker_color = 'red'  THEN m.blue_registration_id
        WHEN e.first_striker_color = 'blue' THEN m.red_registration_id
      END AS defender_reg_id
    FROM exchanges e
    JOIN matches m  ON m.id  = e.match_id
    JOIN phases  ph ON ph.id = m.phase_id
    WHERE ph.tournament_id = p_tournament_id
      AND e.voided = false
      -- A voided bout never took place: neither did its exchanges.
      AND m.status <> 'voided'
      -- A team bout names a team on each side, not a Registration: its blows are no Fighter's.
      AND m.red_team_id IS NULL
      AND m.blue_team_id IS NULL
      -- Only blows carry a point value. A double or a no_exchange has a NULL
      -- first_strike_value and belongs to the value-independent counts in
      -- fighter_exchange_stats, not here.
      AND e.type IN ('clean', 'afterblow')
      AND e.first_strike_value IS NOT NULL
      -- A blow with no striker cannot be attributed to either fighter. Dropping
      -- it here is what lets every (fighter, value) group below hold at least
      -- one real count, so no all-zero row is produced.
      AND e.first_striker_color IS NOT NULL
  )
  SELECT
    regs.reg_id AS registration_id,
    ed.first_strike_value AS point_value,
    COUNT(*) FILTER (WHERE ed.type = 'clean'     AND ed.attacker_reg_id = regs.reg_id) AS hits_given,
    COUNT(*) FILTER (WHERE ed.type = 'afterblow' AND ed.attacker_reg_id = regs.reg_id) AS afterblow_given,
    COUNT(*) FILTER (WHERE ed.type = 'clean'     AND ed.defender_reg_id = regs.reg_id) AS hits_received,
    COUNT(*) FILTER (WHERE ed.type = 'afterblow' AND ed.defender_reg_id = regs.reg_id) AS afterblow_received
  FROM exchange_data ed
  -- One row per fighter per exchange, as fighter_exchange_stats does: a blow is
  -- GIVEN on the attacker's row and RECEIVED on the defender's, so each of the
  -- four counts sees every exchange exactly once.
  CROSS JOIN LATERAL (
    VALUES (ed.red_registration_id), (ed.blue_registration_id)
  ) AS regs(reg_id)
  GROUP BY regs.reg_id, ed.first_strike_value
  -- Ordered by the underlying expressions rather than the RETURNS TABLE column
  -- names, which would be ambiguous against `registrations.registration_id`.
  ORDER BY regs.reg_id, ed.first_strike_value;
$$;

CREATE OR REPLACE FUNCTION tournament_target_value_stats(p_tournament_id UUID)
RETURNS TABLE (
  registration_id UUID,
  person_id       UUID,
  given_name      TEXT,
  family_name     TEXT,
  club_name       TEXT,
  point_value     INTEGER,
  clean_hits      BIGINT
)
LANGUAGE sql STABLE
AS $$
  WITH exchange_data AS (
    SELECT
      e.type,
      e.first_strike_value,
      CASE
        WHEN e.first_striker_color = 'red'  THEN m.red_registration_id
        WHEN e.first_striker_color = 'blue' THEN m.blue_registration_id
      END AS attacker_reg_id
    FROM exchanges e
    JOIN matches m  ON m.id  = e.match_id
    JOIN phases  ph ON ph.id = m.phase_id
    WHERE ph.tournament_id = p_tournament_id
      AND e.voided = false
      -- A voided bout never took place: neither did its exchanges.
      AND m.status <> 'voided'
  ),
  per_reg_value AS (
    SELECT
      attacker_reg_id    AS reg_id,
      first_strike_value AS point_value,
      COUNT(*)           AS clean_hits
    FROM exchange_data
    WHERE type = 'clean'
      AND attacker_reg_id    IS NOT NULL
      AND first_strike_value IS NOT NULL
    GROUP BY attacker_reg_id, first_strike_value
  )
  SELECT
    prv.reg_id          AS registration_id,
    r.person_id,
    p.given_name::text  AS given_name,   -- ::text guards varchar→text structure mismatch
    p.family_name::text AS family_name,
    c.name::text        AS club_name,
    prv.point_value,
    prv.clean_hits
  FROM per_reg_value prv
  JOIN registrations r ON r.id = prv.reg_id
  JOIN persons       p ON p.id = r.person_id
  LEFT JOIN clubs    c ON c.id = p.club_id
  ORDER BY prv.point_value ASC, prv.clean_hits DESC;
$$;
