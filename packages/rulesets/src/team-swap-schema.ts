import { z } from 'zod';
import { COUNTS_OF_WHO, EVERY_BOUNDS } from './team-swap-bounds';

/** A "who" in the engine's English (a refusal's message; the screens word it themselves). */
const WHO_WORDS = {
  together: 'both teams together',
  alternating: 'one team at a time',
  own: 'each team on its own',
} as const;

/**
 * A team Tournament's swap rule (`MatchFormatConfig.teamSwap`). Strict: an unknown key is a
 * refusal, never a silent drop.
 *
 * The pairs are checked here, inside the rule, because they read only the rule. The legal ones
 * are design call 7, `COUNTS_OF_WHO`, which the screens offer too.
 * A check that reads the rest of the format (a points rule with venues, ruling 1288; survivor with
 * best-of, venues or a score counting down, rulings 1231, 1286) is asked for a team Tournament's
 * settings, on every club ruleset save and on the fork (slice 3 plan, call 8), never for an
 * individual Tournament: one seeded with a club's rule may pick venues, and its format must still
 * parse. So that check is `swapRuleRefusal`'s, never a schema's.
 */
export const TeamSwapRuleSchema = z
  .object({
    count: z.enum(['exchanges', 'points', 'seconds']),
    every: z.number().int(),
    who: z.enum(['together', 'alternating', 'own']),
  })
  .strict()
  .superRefine((rule, ctx) => {
    const { min, max } = EVERY_BOUNDS[rule.count];
    if (rule.every < min || rule.every > max) {
      ctx.addIssue({
        code: 'custom',
        path: ['every'],
        message: `every must be ${min} to ${max} ${rule.count}`,
      });
    }
    const allowed: readonly string[] = COUNTS_OF_WHO[rule.who];
    if (!allowed.includes(rule.count)) {
      const counts = [...allowed].sort().join(' or ');
      ctx.addIssue({
        code: 'custom',
        path: ['who'],
        message: `${WHO_WORDS[rule.who]} counts ${counts}, not ${rule.count}`,
      });
    }
  });
