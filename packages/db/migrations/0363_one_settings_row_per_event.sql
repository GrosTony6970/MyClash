-- ─────────────────────────────────────────────────────────────────────────────
-- 0363 — one row of referee rules per Event, and one theme.
--
-- Both tables are read as "the row of this Event", and neither had a key that says so. The first two
-- requests of a page, crossing, each found no row and each made one. From then on the read of the
-- referee rules failed on two rows, the API took that for "none yet", and made another row of defaults
-- on every read: the organiser's rules were gone for good, with no word. Two rows of a theme refused
-- every later save of it.
--
-- Of the rules, the row kept is the newest one that is not all defaults: the read after each save made
-- one more row of defaults, so the newest of all is seldom the organiser's. A theme is one image and
-- holds no date, so a row with an image is kept before one with none. The rules of a Tournament of its
-- own are not used any more (ruling 142); a row that names one is not the Event's, so it is left out of
-- the key.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- Two indexes: no table, rule or function changes, and no web role writes either table (0247).

DELETE FROM pool_assignment_settings
  WHERE id IN (
    SELECT id
      FROM (
        SELECT id,
               row_number() OVER (
                 PARTITION BY event_id
                 ORDER BY
                   (enforce_school_separation, school_separation_strictness, enforce_skill_balance,
                    enforce_referee_no_back_to_back, referee_rest_min_slots, max_bouts_per_day,
                    workshop_conflict_warning, rating_based_ordering, workload_balance,
                    enable_own_pool_rule, enable_own_pool_span_rule, enable_two_roles_rule,
                    enable_capacity_rule)
                     IS DISTINCT FROM
                   (TRUE, 'soft', TRUE, TRUE, 1, 0, TRUE, TRUE, TRUE, TRUE, TRUE, TRUE, TRUE) DESC,
                   created_at DESC,
                   id DESC
               ) AS place
          FROM pool_assignment_settings
         WHERE tournament_id IS NULL
      ) ranked
     WHERE place > 1
  );

CREATE UNIQUE INDEX IF NOT EXISTS pool_assignment_settings_event_key
  ON pool_assignment_settings (event_id)
  WHERE tournament_id IS NULL;

DELETE FROM themes older
  USING themes newer
  WHERE older.event_id = newer.event_id
    AND (older.hero_image_url IS NOT NULL, older.id) < (newer.hero_image_url IS NOT NULL, newer.id);

CREATE UNIQUE INDEX IF NOT EXISTS themes_event_key ON themes (event_id);
