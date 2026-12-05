import { z } from 'zod';

/**
 * The match format's two series keys: best-of rounds and a team Tournament's series of duels.
 * `MatchFormatConfigSchema` (`./match-format`) composes both.
 */

/** Best-of value: an odd integer ≥ 1 (1 = single round). */
const BestOfValueSchema = z
  .number()
  .int()
  .refine((n) => n >= 1 && n % 2 === 1, { message: 'bestOf must be an odd number ≥ 1' });

export const BestOfConfigSchema = z
  .object({
    pool: BestOfValueSchema.default(1),
    /** Optional, falling back to `pool` — see `timeLimitsSeconds.swiss`. */
    swiss: BestOfValueSchema.optional(),
    bracket: BestOfValueSchema.default(1),
    finals: BestOfValueSchema.default(1),
  })
  .default({ pool: 1, bracket: 1, finals: 1 });

/** One phase's duels: 1 to 10 (ruling 1239), and whether every one is fought (ruling 1240). */
const duelsPhase = (fightAll: boolean) =>
  z
    .object({
      count: z.number().int().min(1).max(10),
      fightAll: z.boolean().default(fightAll),
    })
    .strict();

/**
 * A team Tournament's series of duels (`MatchFormatConfig.teamDuels`, slice 6): duel N is seat N
 * against seat N, one round each, and duels won decide the Match (ruling 1238). Pools fight every
 * duel; a bracket and the finals stop once the bout is decided (ruling 1240).
 *
 * No Swiss phase: no team bout is Swiss (ruling 1108). Strict, so a Swiss key is a refusal.
 */
export const TeamDuelsSchema = z
  .object({ pool: duelsPhase(true), bracket: duelsPhase(false), finals: duelsPhase(false) })
  .strict();
