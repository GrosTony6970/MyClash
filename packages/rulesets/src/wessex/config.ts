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
 * A stored match format, any subset of its keys, as a ruleset with no draws starts a Tournament: a Pool
 * bout level at time goes to sudden death, where the schema's own default is a draw. A Pool chain the
 * format sets itself is kept.
 */
export function startWithoutPoolDraws(own: Record<string, unknown>): Record<string, unknown> {
  const levelAtTime = own['levelAtTime'] as Record<string, unknown> | undefined;
  return { ...own, levelAtTime: { pool: [{ kind: 'sudden_death' }], ...levelAtTime } };
}

/** What a new Tournament on `code` starts from. "Wins only" has no draw in a Pool. */
export function wessexDefaultConfig(code: string): WessexConfig {
  const own = code === 'Wessex_League_Wins' ? startWithoutPoolDraws({}) : {};
  return WessexConfigSchema.parse({ matchFormat: own });
}
