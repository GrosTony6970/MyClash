import { z } from 'zod';
import { MAX_AUTHORED_TARGET_VALUE } from '@myclash/rulesets';

/** The longest name of a scoring button: a target's (`TargetSchema`), which seeds it. */
const BUTTON_NAME_MAX = 40;

const buttonName = z.string().trim().max(BUTTON_NAME_MAX);
/** What the first hit of an exchange may be worth, as `createExchangeSchema` takes it. */
const strikePoints = z.number().int().min(1).max(MAX_AUTHORED_TARGET_VALUE);

const cleanButtonSchema = z
  .object({ label: buttonName, value: strikePoints, visible: z.boolean() })
  .strict();

const afterblowButtonSchema = z
  .object({
    label: buttonName,
    defenderLabel: buttonName,
    attackerPts: strikePoints,
    // 0 as well: the same door takes an afterblow worth nothing.
    defenderPts: z.number().int().min(0).max(MAX_AUTHORED_TARGET_VALUE),
    visible: z.boolean(),
  })
  .strict();

/**
 * A Tournament's scoring config, as a create and a settings save send it: any part of it.
 *
 * The buttons are checked here because the pad sends a button's points as they are, and the hit's
 * door refuses what is out of these bounds: a button worth 12 was saved in silence, and the
 * scorekeeper met the refusal in the middle of a bout. Every other key goes through as sent
 * (`normalizeTournamentScoringConfig` reads them).
 */
export const tournamentScoringConfigSchema = z.looseObject({
  buttons: z
    .object({
      clean: z.array(cleanButtonSchema).optional(),
      afterblow: z.array(afterblowButtonSchema).optional(),
    })
    .strict()
    .optional(),
});
