import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

export const ORGANIZER_AI_DRAFT_TYPES = [
  'tournament_config',
  'pool_plan',
  'bracket_plan',
  'schedule_grid',
  'referee_assignments',
] as const;

export type OrganizerAIDraftType = (typeof ORGANIZER_AI_DRAFT_TYPES)[number];

/**
 * The draft types only Claude makes, through the MCP server (design §4b): the Event's settings and
 * its status (slice S3, migration 0331); its pistes added, renamed or deleted, and a venue linked
 * (slice S4, migration 0332, one type per kind so a draft never supersedes another kind's); a
 * Tournament's settings, its delete and its status (slice S5, migration 0333); people added to the
 * Event, registered in a Tournament or taken out of one (slice S6, migration 0334); a later pool
 * round prepared or drawn (slice S7, migration 0335); the Event's referee list, the referees of a Pool,
 * the plan of auto-assign, the lock and the unlock (slice S8, migration 0340); the teams of a team Tournament saved, one
 * deleted, a draw of teams, a team out or back, and their ratings read again (slice S9, migration 0347).
 * They are not the form's (above), so the in-app assistant never drafts them from free text; the draft
 * engine applies them like any other.
 */
export const CLAUDE_DRAFT_TYPES = [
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
  'team_ratings_refresh',
] as const;

export type ClaudeDraftType = (typeof CLAUDE_DRAFT_TYPES)[number];

/** Every type a stored draft may have: the form's and Claude's own. */
export type AssistantDraftType = OrganizerAIDraftType | ClaudeDraftType;

export const isClaudeDraftType = (type: AssistantDraftType): type is ClaudeDraftType =>
  (CLAUDE_DRAFT_TYPES as readonly string[]).includes(type);

const createOrganizerAIDraftSchema = z
  .object({
    draftType: z.enum(ORGANIZER_AI_DRAFT_TYPES),
    prompt: z.string().min(4),
    tournamentId: z.uuid().optional(),
  })
  .strict();
export class CreateOrganizerAIDraftDto extends createZodDto(createOrganizerAIDraftSchema) {}

const updateOrganizerAIDraftSchema = z
  .object({
    summary: z.string().optional(),
    proposedActions: z.array(z.record(z.string(), z.unknown())).optional(),
    validationState: z.record(z.string(), z.unknown()).optional(),
    status: z.enum(['ready', 'rejected']).optional(),
  })
  .strict();
export class UpdateOrganizerAIDraftDto extends createZodDto(updateOrganizerAIDraftSchema) {}
