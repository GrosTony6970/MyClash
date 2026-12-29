/**
 * The settings of a Tournament on a Wessex League ruleset: the shared match format, and whether
 * its Pools are compared per bout. How it scores is code (`./index.ts`), so nothing else is one.
 */
import { z } from 'zod';
import {
  DEFAULT_MATCH_FORMAT_CONFIG,
  MatchFormatConfigSchema,
  parseMatchFormatConfig,
} from '../match-format';

export const WessexConfigSchema = z.object({
  matchFormat: z
    .preprocess((value) => parseMatchFormatConfig(value), MatchFormatConfigSchema)
    .default(DEFAULT_MATCH_FORMAT_CONFIG),
  /** Rank the Pools per bout fought. Never a default: absent is off (the fingerprint). */
  comparePerBout: z.boolean().optional(),
});

export type WessexConfig = z.infer<typeof WessexConfigSchema>;

/**
 * What a new Tournament on `code` starts from. "Wins only" has no draw in a Pool, so a Pool bout
 * level at time goes to sudden death; the schema's own default there is a draw.
 */
export function wessexDefaultConfig(code: string): WessexConfig {
  const { matchFormat } = WessexConfigSchema.parse({});
  if (code !== 'Wessex_League_Wins') return { matchFormat };
  const levelAtTime = { ...matchFormat.levelAtTime, pool: [{ kind: 'sudden_death' as const }] };
  return { matchFormat: { ...matchFormat, levelAtTime } };
}
