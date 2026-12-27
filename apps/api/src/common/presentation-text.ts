import { PRESENTATION_TEXT_MAX, presentationTextOf } from '@myclash/types/presentation';
import { z } from 'zod';

const REFUSALS = {
  too_long: `must be ${PRESENTATION_TEXT_MAX} characters at most`,
  line_break: 'must be on one line',
};

/**
 * The short text of the big screen, as both doors that write it take it: the Fighter's profile and
 * the organiser's list (ruling 1825). Trimmed; '' is no text, null.
 */
export const presentationTextSchema = z.string().transform((input, ctx) => {
  const read = presentationTextOf(input);
  if ('text' in read) return read.text;
  ctx.addIssue({ code: 'custom', message: REFUSALS[read.refused] });
  return z.NEVER;
});
