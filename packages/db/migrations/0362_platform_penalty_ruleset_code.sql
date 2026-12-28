-- ─────────────────────────────────────────────────────────────────────────────
-- 0362 — one penalty ruleset per code and version among those of the platform.
--
-- `penalty_rulesets` has UNIQUE(code, version, owner_organization_id). A super admin may now make a
-- ruleset that belongs to no club: its owner is empty, and two empty values are never equal, so the
-- key lets the same code and version in twice. This index is that key for the rows with no owner.
-- The one such row today is the built-in.
--
-- ── Security posture ────────────────────────────────────────────────────────
--
-- An index only: no table, rule or function changes, and no web role writes this table (0226).

CREATE UNIQUE INDEX IF NOT EXISTS penalty_rulesets_platform_code_version_key
  ON penalty_rulesets (code, version)
  WHERE owner_organization_id IS NULL;
