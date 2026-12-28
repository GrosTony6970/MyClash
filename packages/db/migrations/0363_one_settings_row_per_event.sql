-- ─────────────────────────────────────────────────────────────────────────────
-- 0363 — one row of referee rules per Event, and one theme.
--
-- Both tables are read as "the row of this Event", and neither had a key that says so. The first two
-- requests of a page, crossing, each found no row and each made one. From then on the read of the
-- referee rules failed on two rows, the API took that for "none yet", and made another row of defaults
-- on every read: the organiser's rules were gone for good, with no word. Two rows of a theme refused
-- every later save of it.
--
-- Of the rules, the row kept is the last one made: each save went to it. A theme is one image and holds
-- no date, so a row with an image is kept before one with none. The rules of a Tournament of its own are not used any more
-- (ruling 142); a row that names one is not the Event's, so it is left out of the key.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- Two indexes: no table, rule or function changes, and no web role writes either table (0247).

DELETE FROM pool_assignment_settings older
  USING pool_assignment_settings newer
  WHERE older.event_id = newer.event_id
    AND older.tournament_id IS NULL
    AND newer.tournament_id IS NULL
    AND (older.created_at, older.id) < (newer.created_at, newer.id);

CREATE UNIQUE INDEX IF NOT EXISTS pool_assignment_settings_event_key
  ON pool_assignment_settings (event_id)
  WHERE tournament_id IS NULL;

DELETE FROM themes older
  USING themes newer
  WHERE older.event_id = newer.event_id
    AND (older.hero_image_url IS NOT NULL, older.id) < (newer.hero_image_url IS NOT NULL, newer.id);

CREATE UNIQUE INDEX IF NOT EXISTS themes_event_key ON themes (event_id);
