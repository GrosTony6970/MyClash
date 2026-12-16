-- 0323: a programme block is named at display, in the reader's language (the Tournament wizard,
-- S4, ruling 85; spec `docs/superpowers/specs/2026-12-16-programme-and-finish-design.md`).
--
-- Marie's Event is French; Léa reads its programme in English. Suggest stored "Lunch Break" and
-- "Longsword — Pools" as each block's label, and every reader showed that English text. Now Suggest
-- stores no name: a competition block is named from its Tournament, phase and round, and a bar
-- from its kind, each by the reader's app in the reader's language. A name the organiser types is
-- stored and shown as typed.
--
-- WHAT CHANGES on `event_programme_blocks`.
--   1. `label` may be null: no typed name. A typed name is never blank
--      (`event_programme_blocks_label_not_blank`).
--   2. `name_kind`: what an unnamed admin or break bar is (registration, referee meeting, lunch,
--      break). An admin bar and a break bar carry nothing else that tells them apart.
--   3. Every block can be named (`event_programme_blocks_named`): a typed name, or a competition
--      block (named from its Tournament), or a bar with its kind.
--
-- The archive copies the whole row (`exports/archive.tables.ts`, no column list): nothing to
-- register. No RLS change: the table's rules read rows, not columns.

ALTER TABLE event_programme_blocks ALTER COLUMN label DROP NOT NULL;

ALTER TABLE event_programme_blocks
  ADD COLUMN IF NOT EXISTS name_kind text;

ALTER TABLE event_programme_blocks
  DROP CONSTRAINT IF EXISTS event_programme_blocks_name_kind_known;
ALTER TABLE event_programme_blocks
  ADD CONSTRAINT event_programme_blocks_name_kind_known
  CHECK (name_kind IS NULL OR name_kind IN ('registration', 'referee_meeting', 'lunch', 'break'));

ALTER TABLE event_programme_blocks
  DROP CONSTRAINT IF EXISTS event_programme_blocks_label_not_blank;
ALTER TABLE event_programme_blocks
  ADD CONSTRAINT event_programme_blocks_label_not_blank
  CHECK (label IS NULL OR btrim(label) <> '');

ALTER TABLE event_programme_blocks
  DROP CONSTRAINT IF EXISTS event_programme_blocks_named;
ALTER TABLE event_programme_blocks
  ADD CONSTRAINT event_programme_blocks_named
  CHECK (label IS NOT NULL OR block_type = 'competition' OR name_kind IS NOT NULL);

COMMENT ON COLUMN event_programme_blocks.label IS
  'A name the organiser typed, shown as typed; null: named at display, in the reader''s language (0323).';
COMMENT ON COLUMN event_programme_blocks.name_kind IS
  'What an unnamed admin or break bar is, so the reader''s app names it (0323).';
