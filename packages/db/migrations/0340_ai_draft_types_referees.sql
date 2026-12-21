-- Slice S8 of Claude's Event setup (rulings 1049, 1050, 1063): Claude drafts the Event's referees as
-- assistant drafts, one type per kind so a draft of one kind never supersedes a draft of another:
-- `referee_roster` (action `update_referees`: people put on the referee list or taken off it, their
-- roles and days), `pool_crew` (`set_pool_crew`: the referees of one Pool), `referee_auto_assign`
-- (`auto_assign_referees`), `referee_lock` (`lock_referees`) and `referee_unlock`
-- (`unlock_referees`). The API keeps them on Claude's own list (organizer-ai-assistant.dto.ts), never
-- the in-app form's.
--
-- 0335's pattern: the named CHECK is dropped by that name, and the widened one takes the same name,
-- so after a replay one draft_type CHECK is left. No IF EXISTS: a wrong name must fail the replay,
-- not leave the old CHECK beside the new one. 0334's CHECK of the addresses stays: only an open
-- `people_add` draft holds some.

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
      'registrations_remove',
      'pool_round_prepare',
      'pool_round_draw',
      'referee_roster',
      'pool_crew',
      'referee_auto_assign',
      'referee_lock',
      'referee_unlock'
    )
  );
