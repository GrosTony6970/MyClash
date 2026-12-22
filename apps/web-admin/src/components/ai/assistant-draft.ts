import type { ReadableDraftAction } from '@myclash/types';
import { PEOPLE_DRAFT_CLOSED_CODE } from '@myclash/types/people-draft-closed';

/**
 * A draft's type: the form's five, and Claude's own (the Event, slice S3; its pistes and venues,
 * slice S4; a Tournament's settings, delete and status, slice S5; people and their Registrations,
 * slice S6; a later pool round, slice S7; the referee list, the referees of a Pool, the plan of
 * auto-assign, the lock and the unlock, slice S8; the teams of a Tournament, slice S9), which only the history shows: the form never offers them.
 */
export type DraftType =
  | 'tournament_config'
  | 'pool_plan'
  | 'bracket_plan'
  | 'schedule_grid'
  | 'referee_assignments'
  | 'event_settings'
  | 'event_status'
  | 'lices_add'
  | 'lice_rename'
  | 'lice_delete'
  | 'venue_link'
  | 'tournament_settings'
  | 'tournament_delete'
  | 'tournament_status'
  | 'people_add'
  | 'registrations_add'
  | 'registrations_remove'
  | 'pool_round_prepare'
  | 'pool_round_draw'
  | 'referee_roster'
  | 'pool_crew'
  | 'referee_auto_assign'
  | 'referee_lock'
  | 'referee_unlock'
  | 'teams_save'
  | 'team_delete'
  | 'team_draw'
  | 'team_out'
  | 'team_ratings_refresh';

/**
 * A draft as the assistant answers it (`mapDraft`, organizer-ai-assistant.service.ts): the
 * assistant page reads it, and the chat's proposal card reads the same answer (call U).
 */
export interface AssistantDraft {
  id: string;
  tournamentId: string | null;
  draftType: DraftType;
  prompt: string;
  summary: string | null;
  /** The actions by name (call U): what the page and the card show. */
  readable: ReadableDraftAction[];
  validationState: { ok?: boolean; warnings?: string[]; errors?: string[] };
  status: 'draft' | 'ready' | 'failed' | 'applied' | 'rejected';
  /** An Apply started: on a `failed` draft, it stopped before it finished (ruling 997). */
  applyStarted: boolean;
  error: string | null;
  createdAt?: string;
  /** A referee draft of a team Pool or bout, whose Fighters rule 8 cannot check. */
  uncheckedFighters?: true;
  /**
   * A draft of a team Tournament's Pools or bracket (Call 25): the teams that break a team rule or
   * miss data, `[]` for none, null when MyClash could not check them (`DraftTeamRulesLine`).
   */
  teamsBreakingRules?: string[] | null;
}

/** A people draft MyClash closed itself: nobody answered it for a day, or somebody in it left. */
export function closedByMyClash(draft: Pick<AssistantDraft, 'status' | 'error'>): boolean {
  return draft.status === 'rejected' && draft.error === PEOPLE_DRAFT_CLOSED_CODE;
}

/** A `failed` draft whose Apply started: part of it may have run, and it stays as it is. */
export function partlyApplied(draft: Pick<AssistantDraft, 'status' | 'applyStarted'>): boolean {
  return draft.status === 'failed' && draft.applyStarted;
}
