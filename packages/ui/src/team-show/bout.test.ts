import { DEFAULT_MATCH_FORMAT_CONFIG, type MatchFormatConfig } from '@myclash/types';
import { describe, expect, it } from 'vitest';
import type { ExchangeRow } from '../types/match-events';
import { inOpenRound, type TvBout } from './bout';

/**
 * The open round's rows, as the TV's team lines count them: on the bout's plan (slice 6 plan, call
 * 30), so a series of one duel runs rounds too, while a bout of one round keeps every row.
 */
const ONE_DUEL: MatchFormatConfig = {
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  teamDuels: {
    pool: { count: 1, fightAll: true },
    bracket: { count: 1, fightAll: false },
    finals: { count: 1, fightAll: false },
  },
};

const bout = (more: Partial<TvBout>): TvBout => ({
  matchFormat: DEFAULT_MATCH_FORMAT_CONFIG,
  phaseType: 'single_elim',
  matchNumberLabel: 'SF1',
  currentRound: 2,
  bestOf: 1,
  redSideId: 'lyon',
  blueSideId: 'paris',
  ...more,
});

const row = (id: string, round: number) =>
  ({ id, voided: false, round_number: round }) as unknown as ExchangeRow;
const ROWS = [row('duel 1', 1), row('extra', 2)];
const ids = (rows: ExchangeRow[]) => rows.map((one) => one.id);

describe('inOpenRound', () => {
  it('a bracket bout of one duel, in its extra duel: the extra duel’s rows only', () => {
    expect(ids(inOpenRound(bout({ matchFormat: ONE_DUEL }), ROWS))).toEqual(['extra']);
  });

  it('a best-of-3 in round 2: round 2’s rows; a bout of one round: every row', () => {
    expect(ids(inOpenRound(bout({ bestOf: 3 }), ROWS))).toEqual(['extra']);
    expect(ids(inOpenRound(bout({}), ROWS))).toEqual(['duel 1', 'extra']);
  });
});
