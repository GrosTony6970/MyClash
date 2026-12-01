import { SUPPORTED_LOCALES, type Locale } from '@myclash/i18n';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

const createConversationSchema = z
  .object({
    tournamentId: z.string().uuid().nullable().optional(),
    title: z.string().max(200).nullable().optional(),
  })
  .strict();
export class CreateConversationDto extends createZodDto(createConversationSchema) {}

/**
 * A message, and the screen's language: the chat's notes are written into the conversation in it
 * (hard rule 6, ruling 1172). Required, as on the query panel: a client that forgets it is refused,
 * not answered in English.
 */
const sendMessageSchema = z
  .object({
    content: z.string().min(1).max(4000),
    locale: z.enum(SUPPORTED_LOCALES as readonly [Locale, ...Locale[]]),
  })
  .strict();
export class SendMessageDto extends createZodDto(sendMessageSchema) {}

/** A decision on a proposal: its note is written into the conversation in this language. */
const decisionQuerySchema = z
  .object({ locale: z.enum(SUPPORTED_LOCALES as readonly [Locale, ...Locale[]]) })
  .strict();
export class DecisionQueryDto extends createZodDto(decisionQuerySchema) {}

const renameConversationSchema = z
  .object({
    title: z.string().min(1).max(200),
  })
  .strict();
export class RenameConversationDto extends createZodDto(renameConversationSchema) {}
