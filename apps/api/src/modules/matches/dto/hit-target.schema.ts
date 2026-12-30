import { z } from 'zod';

/** The longest name the `exchanges` columns hold, in characters (0374). */
const TARGET_NAME_MAX = 40;

/**
 * The name of a target, as the pad's button showed it. It never refuses a hit: a refused hit is held
 * on the tablet and holds its bout, and a name is worth less than the hit. So what the database
 * would not take is taken out (a control character, half an emoji), a long name is cut, and one that
 * holds nothing is no name.
 */
export const hitTargetSchema = z
  .string()
  .transform((name) => {
    const clean = [...name.replace(/[\p{Cc}\p{Cs}]/gu, '').trim()].slice(0, TARGET_NAME_MAX);
    return clean.join('').trim() || null;
  })
  .nullable()
  .optional();
