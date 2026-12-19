-- Slice S4 of Claude's Event setup (rulings 1049, 1050, 1057): Claude drafts an Event's pistes
-- and venues as assistant drafts, one type per kind so a draft of one kind never supersedes a
-- draft of another: `lices_add` (action `create_lices`), `lice_rename` (`rename_lice`),
-- `lice_delete` (`delete_lice`) and `venue_link` (`link_venue`). The API keeps them on Claude's
-- own list (organizer-ai-assistant.dto.ts), never the in-app form's.
--
-- 0331's pattern: its named CHECK is dropped by that name, and the widened one takes the same
-- name, so after a replay one draft_type CHECK is left. No IF EXISTS: a wrong name must fail the
-- replay, not leave the old CHECK beside the new one. The table stays closed to every web role
-- (no read rule since 0273).

ALTER TABLE organizer_ai_assistant_drafts
  DROP CONSTRAINT organizer_ai_assistant_drafts_draft_type_allowed;

ALTER TABLE organizer_ai_assistant_drafts
  ADD CONSTRAINT organizer_ai_assistant_drafts_draft_type_allowed
  CHECK (
    draft_type IN (
      'tournament_config',
      'pool_plan',
      'bracket_plan',
      'schedule_grid',
      'referee_assignments',
      'event_settings',
      'event_status',
      'lices_add',
      'lice_rename',
      'lice_delete',
      'venue_link'
    )
  );
