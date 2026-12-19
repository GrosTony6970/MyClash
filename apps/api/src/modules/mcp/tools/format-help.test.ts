import { describe, expect, it } from 'vitest';
import {
  BRACKET_SIZE_CHOICES,
  DEFAULT_FORMAT,
  FORMAT_CARDS,
  FORMAT_ENDINGS,
  FORMAT_STARTS,
  POOL_SIZES,
  POOL_TARGET_DEFAULT,
  TEAM_CARDS,
  withCard,
  type FormatRule,
  type RoundCut,
  type TournamentFormat,
} from '@myclash/types/tournament-format';
import { RULE_MESSAGES } from '../../events/tournament-format';
import { TEAM_FORMAT_REFUSAL } from '../../events/tournament-kind';
import { checkFormat, checkFormatInput, myclashFormats } from './format-help';
import { expectNoRawIds } from './no-raw-ids.test-helper';

const cut = (goOn: number | null, tiers: RoundCut['tiers'] = null): RoundCut => ({
  goOn,
  by: 'overall',
  tiers,
});

const format = (over: Partial<TournamentFormat>): TournamentFormat => ({
  ...DEFAULT_FORMAT,
  ...over,
});

/** One format per rule, breaking that rule alone: a new rule fails the compile here. */
const BREAKS: Record<FormatRule, TournamentFormat> = {
  format_empty: format({ start: 'none', ending: 'none' }),
  rounds_need_pools: format({ start: 'swiss', poolRounds: 2, cuts: [cut(8)] }),
  pool_size: format({ poolSize: 2 }),
  bracket_size: format({ bracketSize: 10 }),
  tiers_need_upper: format({
    poolRounds: 2,
    cuts: [cut(null, { lower: null, back: { way: 'places' } })],
  }),
  lower_seats_fill_next: format({
    poolRounds: 3,
    cuts: [cut(16, { lower: 8, back: { way: 'seats', seats: 8 } }), cut(8)],
  }),
  round_three_too_many: format({ poolRounds: 3, cuts: [cut(8), cut(12)] }),
};

describe('myclash_formats', () => {
  const answer = myclashFormats('myclash.fr');

  it('lists the six cards from their owner, each with its name and whether a team runs it', () => {
    expect(
      answer.cards.map(({ id, start, poolRounds, ending }) => ({ id, start, poolRounds, ending })),
    ).toEqual(
      FORMAT_CARDS.map(({ id, start, poolRounds, ending }) => ({ id, start, poolRounds, ending })),
    );
    expect(answer.cards.filter((card) => card.team).map((card) => card.id)).toEqual(TEAM_CARDS);
    // The Format step's English title, never a key.
    expect(answer.cards[0]).toMatchObject({
      id: 'pools-single',
      name: 'Pools, then single elimination',
    });
    const names = answer.cards.map((card) => card.name);
    expect(names.every((name) => name.length > 0 && !name.startsWith('['))).toBe(true);
    expect(new Set(names).size).toBe(names.length);
  });

  it('answers the starts, endings, sizes and the choices of a save', () => {
    expect(answer).toMatchObject({
      starts: FORMAT_STARTS,
      endings: FORMAT_ENDINGS,
      poolSize: { min: POOL_SIZES.min, max: POOL_SIZES.max, default: POOL_TARGET_DEFAULT },
      bracketSizes: BRACKET_SIZE_CHOICES,
      poolRounds: [1, 2, 3],
      rankings: ['last-round', 'stage-first', 'score-first'],
      cutKinds: ['overall', 'by-pool-place'],
      waysBack: ['places', 'common', 'seats'],
    });
    expectNoRawIds(answer);
  });

  it("answers the guide's formats page, and leaves it out with no DOMAIN", () => {
    expect(answer.guide).toEqual({
      en: 'https://myclash.fr/en/guide/formats',
      fr: 'https://myclash.fr/guide/formats',
    });
    expect(myclashFormats(null)).not.toHaveProperty('guide');
  });
});

describe('check_format', () => {
  it.each(FORMAT_CARDS.map((card) => card.id))('runs the card %s as it is', (id) => {
    expect(checkFormat(withCard(DEFAULT_FORMAT, id))).toEqual({ runs: true, card: id, issues: [] });
  });

  it.each(Object.keys(BREAKS) as FormatRule[])(
    "says the rule %s in the save's sentence",
    (rule) => {
      const answer = checkFormat(BREAKS[rule]);
      expect(answer.runs).toBe(false);
      expect(answer.issues).toEqual([RULE_MESSAGES[rule]]);
      expectNoRawIds(answer);
    },
  );

  it('refuses a count of cuts that does not fit the pool rounds', () => {
    expect(checkFormat(format({ poolRounds: 2, cuts: [] }))).toEqual({
      runs: false,
      card: 'two-rounds-single',
      issues: ['A Tournament of 2 pool rounds has 1 cuts.'],
    });
  });

  it.each([
    ['who go on', [cut(1)], 'The number who go on after a round is at least 2.'],
    ['who go on', [cut(501)], 'The number who go on after a round is at most 500.'],
    [
      'in a Lower level',
      [cut(16, { lower: 1, back: { way: 'places' } })],
      'The number in a Lower level is at least 2.',
    ],
    [
      'of seats back',
      [cut(16, { lower: 8, back: { way: 'seats', seats: 0 } })],
      'The number of seats back from a Lower level is at least 1.',
    ],
  ])('takes a count %s out of bounds and says its bound in words', (_, cuts, sentence) => {
    const sent = format({ poolRounds: 2, cuts });
    // The SDK's check lets it through; the save's schema refuses it, in words.
    expect(checkFormatInput.safeParse(sent).success).toBe(true);
    expect(checkFormat(sent)).toEqual({
      runs: false,
      card: 'two-rounds-single',
      issues: [sentence],
    });
  });

  it("refuses Swiss and double elimination for a team, in the save's sentence", () => {
    const swiss = withCard(DEFAULT_FORMAT, 'swiss-single');
    expect(checkFormat(swiss, true)).toEqual({
      runs: false,
      card: 'swiss-single',
      issues: [TEAM_FORMAT_REFUSAL],
    });
    expect(checkFormat(withCard(DEFAULT_FORMAT, 'pools-double'), true).issues).toEqual([
      TEAM_FORMAT_REFUSAL,
    ]);
    expect(checkFormat(swiss).runs).toBe(true);
    expect(checkFormat(withCard(DEFAULT_FORMAT, 'two-rounds-single'), true).runs).toBe(true);
  });

  it('takes a format that breaks a rule, so the tool answers it, and refuses a wrong shape', () => {
    expect(checkFormatInput.safeParse(BREAKS.round_three_too_many).success).toBe(true);
    expect(checkFormatInput.safeParse(format({ poolRounds: 2, cuts: [] })).success).toBe(true);
    expect(checkFormatInput.safeParse({ ...DEFAULT_FORMAT, poolRounds: 4 }).success).toBe(false);
    expect(checkFormatInput.safeParse({ ...DEFAULT_FORMAT, rounds: 2 }).success).toBe(false);
  });
});
