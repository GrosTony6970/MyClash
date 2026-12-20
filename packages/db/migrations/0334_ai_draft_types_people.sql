-- Slice S6 of Claude's Event setup (rulings 1049, 1050, 1053, 1061): Claude drafts people added to
-- the Event, registered in a Tournament or taken out of one, as assistant drafts, one type per kind
-- so a draft of one kind never supersedes a draft of another: `people_add` (action `add_people`),
-- `registrations_add` (`register`) and `registrations_remove` (`unregister`). The API keeps them on
-- Claude's own list (organizer-ai-assistant.dto.ts), never the in-app form's.
--
-- 0333's pattern: the named CHECK is dropped by that name, and the widened one takes the same name,
-- so after a replay one draft_type CHECK is left. No IF EXISTS: a wrong name must fail the replay,
-- not leave the old CHECK beside the new one.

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
      'venue_link',
      'tournament_settings',
      'tournament_delete',
      'tournament_status',
      'people_add',
      'registrations_add',
      'registrations_remove'
    )
  );

-- The addresses of the people a `people_add` draft adds, one entry per person of its action, in
-- order (null: none given); NULL when no person has one. They never enter proposed_actions_json,
-- so no answer and no history shows one. The table stays closed to every web role (no read rule
-- since 0273), so this column needs none.
ALTER TABLE organizer_ai_assistant_drafts
  ADD COLUMN people_emails jsonb NULL;

-- Ruling 1053, as a rule of the database: a draft holds addresses only while it waits for an
-- answer. A write that closes a draft (applied, rejected, or an Apply that started) and keeps them
-- is refused, and so is any other draft type that holds some.
ALTER TABLE organizer_ai_assistant_drafts
  ADD CONSTRAINT organizer_ai_assistant_drafts_people_emails_open
  CHECK (
    people_emails IS NULL
    OR (
      draft_type = 'people_add'
      AND status IN ('draft', 'ready', 'failed')
      AND applied_at IS NULL
    )
  );
