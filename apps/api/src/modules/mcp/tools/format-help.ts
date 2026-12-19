/**
 * format-help.ts — Claude answers questions about Tournament formats (design S2, rulings 1047,
 * 1050). Marie asks "can I run Pools of 8, then the top 4 of each Pool in a second round, then a
 * bracket of 16?". `myclash_formats` lists what a format may hold; `check_format` runs the rules a
 * save of the format runs, so the answer cannot drift from what MyClash accepts. Nothing is read
 * from the database and nothing is written: any signed-in person may ask.
 */
import { messages } from '@myclash/i18n';
import {
  BRACKET_SIZE_CHOICES,
  cardOf,
  FORMAT_CARDS,
  FORMAT_ENDINGS,
  FORMAT_STARTS,
  POOL_SIZES,
  POOL_TARGET_DEFAULT,
  TEAM_CARDS,
  teamFormatIssue,
  type FormatCardId,
  type TournamentFormat,
} from '@myclash/types/tournament-format';
import { z } from 'zod';
import {
  formatChoices,
  roundCutSchema,
  roundTiersSchema,
  tournamentFormatSchema,
  wayBackSchema,
  type AssertTrue,
  type Exact,
} from '../../events/tournament-format';
import { TEAM_FORMAT_REFUSAL } from '../../events/tournament-kind';
import { guideOf } from './guide-address';

/** `two-rounds-single` → `twoRoundsSingle`: a card's key among the format screen's words. */
type CamelOf<S extends string> = S extends `${infer Head}-${infer Tail}`
  ? `${Head}${Capitalize<CamelOf<Tail>>}`
  : S;

const CARD_WORDS = messages.en.organizer.tournaments.formatCards.card;

/**
 * A card's plain name: its title on the Format step, in English (`format-card-words.ts`' keys);
 * "Custom" for a mix no card has. `event_info` names a Tournament's format with it too.
 */
export const cardName = (id: FormatCardId | 'custom'): string =>
  CARD_WORDS[
    id.replace(/-(\w)/g, (_, first: string) => first.toUpperCase()) as CamelOf<
      FormatCardId | 'custom'
    >
  ].title;

/**
 * Everything a format may hold, from the owners the save and the Format step read, and the guide's
 * formats page (left out with no `DOMAIN`).
 */
export function myclashFormats(domain: string | null) {
  return {
    cards: FORMAT_CARDS.map((card) => ({
      id: card.id,
      name: cardName(card.id),
      start: card.start,
      poolRounds: card.poolRounds,
      ending: card.ending,
      team: TEAM_CARDS.includes(card.id),
    })),
    starts: FORMAT_STARTS,
    endings: FORMAT_ENDINGS,
    ...formatChoices(),
    poolSize: { ...POOL_SIZES, default: POOL_TARGET_DEFAULT },
    bracketSizes: BRACKET_SIZE_CHOICES,
    ...guideOf(domain, 'formats'),
  };
}

/** A count the save bounds, by its type only: a count out of bounds reaches `checkFormat`. */
const count = z.number().int();
const [places, common, seats] = wayBackSchema.options;

/**
 * `check_format`'s input: the stored format's fields, without the schema's rules or the bounds of
 * its counts (who goes on, a Lower level, its seats back). The SDK refuses a wrong type before the
 * tool runs; a broken rule or a count out of bounds must reach the tool, which answers it in words.
 */
export const checkFormatInput = z.strictObject({
  ...tournamentFormatSchema.shape,
  cuts: z.array(
    roundCutSchema.extend({
      goOn: count.nullable(),
      tiers: roundTiersSchema
        .extend({
          lower: count.nullable(),
          back: z.discriminatedUnion('way', [places, common, seats.extend({ seats: count })]),
        })
        .nullable()
        .default(null),
    }),
  ),
});

/** The input takes the stored shape exactly: a field or way back the save gains stops the compile. */
export type CheckFormatInputIsTheContract = AssertTrue<
  Exact<z.infer<typeof checkFormatInput>, TournamentFormat>
>;

/** The counts whose bounds the save's schema says in zod's own sentence, by their field. */
const COUNT_NAMES: Record<string, string> = {
  goOn: 'number who go on after a round',
  lower: 'number in a Lower level',
  seats: 'number of seats back from a Lower level',
};

/** An issue of the save's schema in words: a count's bound read off the issue, or its sentence. */
function wordsOf(issue: z.core.$ZodIssue): string {
  const name = COUNT_NAMES[String(issue.path.at(-1))];
  if (issue.code === 'too_small' && name) return `The ${name} is at least ${issue.minimum}.`;
  if (issue.code === 'too_big' && name) return `The ${name} is at most ${issue.maximum}.`;
  return issue.message;
}

export interface CheckFormatAnswer {
  /** True when a save of this format would pass. */
  runs: boolean;
  card: FormatCardId | 'custom';
  /** Each broken rule in the sentence the save refuses with, a count's bound in plain words. */
  issues: string[];
}

/** The save's own schema (its counts, cut count and `formatIssues`), and a team's own rule. */
export function checkFormat(format: TournamentFormat, team = false): CheckFormatAnswer {
  const parsed = tournamentFormatSchema.safeParse(format);
  const issues = parsed.success ? [] : parsed.error.issues.map(wordsOf);
  if (team && teamFormatIssue(format)) issues.push(TEAM_FORMAT_REFUSAL);
  return { runs: issues.length === 0, card: cardOf(format), issues };
}
