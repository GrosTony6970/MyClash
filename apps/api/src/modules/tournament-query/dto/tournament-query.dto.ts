import { SUPPORTED_LOCALES, type Locale } from '@myclash/i18n';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

/**
 * A question, and the screen's language: the answer is worded in it (rulings 1138, 1140). The
 * language is required, so a client that forgets it is refused, not answered in English.
 */
const tournamentQuerySchema = z
  .object({
    question: z.string(),
    locale: z.enum(SUPPORTED_LOCALES as readonly [Locale, ...Locale[]]),
  })
  .strict();
export class TournamentQueryDto extends createZodDto(tournamentQuerySchema) {}

/** The one list of who may use a Tournament's queries; the table's CHECK holds the same three. */
export const QUERY_ACCESS_POLICIES = [
  'organizers_only',
  'organizers_head_judges',
  'anyone_with_tournament_access',
] as const;

const tournamentQuerySettingsSchema = z
  .object({
    accessPolicy: z.enum(QUERY_ACCESS_POLICIES).optional(),
    rateLimitPerHour: z.number().optional(),
  })
  .strict();
export class TournamentQuerySettingsDto extends createZodDto(tournamentQuerySettingsSchema) {}
