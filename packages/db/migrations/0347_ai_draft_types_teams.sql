-- Slice S9 of Claude's Event setup (rulings 1076, 1080): Claude drafts the teams of a team Tournament as
-- assistant drafts, one type per kind so a draft of one kind never supersedes a draft of another:
-- `teams_save` (action `save_teams`: teams made or changed, with their members), `team_delete`
-- (`delete_team`), `team_draw` (`draw_teams`), `team_out` (`set_team_out`: taken out, brought back) and
-- `team_ratings_refresh` (`refresh_team_ratings`). The API keeps them on Claude's own list
-- (organizer-ai-assistant.dto.ts), never the in-app form's.
--
-- 0340's pattern: the named CHECK is dropped by that name, and the widened one takes the same name, so
-- after a replay one draft_type CHECK is left. No IF EXISTS: a wrong name must fail the replay, not leave
-- the old CHECK beside the new one.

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
      'referee_unlock',
      'teams_save',
      'team_delete',
      'team_draw',
      'team_out',
      'team_ratings_refresh'
    )
  );
