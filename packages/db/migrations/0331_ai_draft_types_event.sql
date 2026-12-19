-- Slice S3 of Claude's Event setup (rulings 1049, 1050): Claude drafts an Event's settings
-- (`event_settings`, action `update_event`) and its status (`event_status`, action
-- `set_event_status`) as assistant drafts, beside the in-app form's five types. The API keeps the
-- form's list and Claude's own list apart (organizer-ai-assistant.dto.ts); the column takes both.
--
-- 0031 declared the CHECK inline, so Postgres named it
-- organizer_ai_assistant_drafts_draft_type_check. It is dropped by that name, and the widened one
-- gets a name of its own (0287's pattern): after a replay, the old name must be gone and one
-- draft_type CHECK left. No IF EXISTS: a wrong name must fail the replay, not leave the old CHECK
-- beside the new one. The table stays closed to every web role (no read rule since 0273).

ALTER TABLE organizer_ai_assistant_drafts
  DROP CONSTRAINT organizer_ai_assistant_drafts_draft_type_check;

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
      'event_status'
    )
  );
