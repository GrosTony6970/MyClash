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
 * The draft types only Claude makes, through the MCP server (slice S3, design §4b): the Event's
 * settings and its status. They are not the form's (above), so the in-app assistant never drafts
 * them from free text; the draft engine applies them like any other (migration 0331).
 */
export const CLAUDE_DRAFT_TYPES = ['event_settings', 'event_status'] as const;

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
