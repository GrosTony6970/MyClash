/**
 * Survivor ("each team on its own") at the API's writes (slice 3b, S4; rulings 1231, 1286): best-of
 * above 1 in any phase, venues and a score that counts down are refused with it, on a team
 * Tournament's settings PATCH, its create and a move of its pair that carries a match format. An
 * individual Tournament is never asked (call 8): a club's survivor rule never blocks it. A re-pin
 * sends no match format and asks nothing: a refused rule arrives stored, and is never in force.
 *
 * Over the REAL `updateTournament`, `createTournament` and re-pin.
 */
import { computeMatchFormatScore } from '@myclash/rules';
import { parseMatchFormatConfig } from '@myclash/rulesets';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as MatchRuleset from '../phases/match-ruleset';
import { writesTo } from '../../common/testing/supabase-chain';
import { seedHarness } from './create-tournament.fixtures';
import {
  assertOrgRole,
  CLUB,
  expectedOf,
  harness,
  ON_CLUB_1_0_0,
  ON_TF_1_0_0,
  OWN,
  refusal,
  type Row,
} from './rules-write.fixtures';

vi.mock('../phases/match-ruleset', async (original) => ({
  ...(await original<typeof MatchRuleset>()),
  restampUnstartedMatches: vi.fn(() => Promise.resolve()),
}));

const SURVIVOR = { count: 'points', every: 5, who: 'own' };

/** Each value survivor cannot be played with, and the code that refuses it. */
const REFUSED: Array<[string, Row, string]> = [
  ['best-of 3 in the finals', { bestOf: { finals: 3 } }, 'survivor_with_best_of'],
  ['venues', { scoringUnit: 'venues' }, 'survivor_with_venues'],
  ['a score counting down', { scoringDirection: 'reverse_zero_loses' }, 'survivor_counting_down'],
];

/** A TF_v1 Tournament of `kind` storing `format` on top of the organiser's own. */
const on = (kind: 'team' | 'individual', format: Row = {}): Row => ({
  ...ON_TF_1_0_0,
  entrant_kind: kind,
  ruleset_config: { ...OWN, matchFormat: { ...OWN.matchFormat, ...format } },
});
const sendFormat = (format: Row, over: Row = {}) =>
  ({ rulesetConfig: { matchFormat: format }, ...over }) as never;

/** The club ruleset whose 1.0.1 (the version a move takes) seeds `format` on top of its own. */
const clubSeeding = (format: Row) => ({
  ...CLUB,
  versions: CLUB.versions.map((version) => ({
    ...version,
    match_format_defaults: { ...version.match_format_defaults, ...format },
  })),
});

const formatOf = (h: { settings(): Record<string, Record<string, unknown>> | undefined }) =>
  h.settings()?.['matchFormat'];

beforeEach(() => {
  vi.clearAllMocks();
  assertOrgRole.mockResolvedValue(undefined);
});

describe.each(REFUSED)('survivor with %s, on a team Tournament', (_name, format, code) => {
  it('is refused by a PATCH of the rule, and nothing is written', async () => {
    const h = harness(on('team', format));
    const answer = await refusal(
      h.svc.updateTournament('t1', sendFormat({ teamSwap: SURVIVOR }), 'u1'),
    );
    expect(answer).toMatchObject({ status: 400, body: { code } });
    expect(writesTo(h.db, 'tournaments')).toEqual([]);
  });

  it('is refused when sent alone onto a stored survivor rule: the merge is judged', async () => {
    const h = harness(on('team', { teamSwap: SURVIVOR }));
    const answer = await refusal(h.svc.updateTournament('t1', sendFormat(format), 'u1'));
    expect(answer).toMatchObject({ status: 400, body: { code } });
    expect(writesTo(h.db, 'tournaments')).toEqual([]);
  });

  it('is refused by a move to a club pair holding survivor, sent with the move', async () => {
    const h = harness(on('team'), clubSeeding({ teamSwap: SURVIVOR }));
    const move = sendFormat(format, { rulesetCode: 'custom_club' });
    const answer = await refusal(h.svc.updateTournament('t1', move, 'u1'));
    expect(answer).toMatchObject({ status: 400, body: { code } });
    expect(writesTo(h.db, 'tournaments')).toEqual([]);
  });

  it("is refused by a create from a club's survivor rule, and inserts nothing", async () => {
    const { svc, inserted } = seedHarness({
      customRow: {
        is_system: false,
        base_code: null,
        tf_config: null,
        match_format_defaults: { teamSwap: SURVIVOR },
        double_penalty_formula: null,
        targets: [{ name: 'Hit', value: 1 }],
        has_afterblow: false,
        afterblow_mode: null,
        afterblow_valuation: null,
      },
    });
    const dto = {
      slug: 's',
      name: 'T',
      rulesetCode: 'custom_relay',
      rulesetVersion: '1.0.0',
      entrantKind: 'team',
      rulesetConfig: { matchFormat: format },
    } as never;
    await expect(svc.createTournament('e1', dto, 'u1')).rejects.toMatchObject({
      response: { code },
    });
    expect(inserted()).toBeNull();
  });
});

describe('an individual Tournament made from a club ruleset holding survivor (call 8)', () => {
  const ROW = {
    ...ON_CLUB_1_0_0,
    entrant_kind: 'individual',
    ruleset_config: { matchFormat: { pointCap: 7, teamSwap: SURVIVOR } },
  };

  it.each(REFUSED)('takes %s, and keeps the rule as stored', async (_name, format) => {
    const h = harness(ROW, CLUB);
    await h.svc.updateTournament('t1', sendFormat(format), 'u1');
    expect(formatOf(h)).toMatchObject({ ...format, teamSwap: SURVIVOR });
  });
});

describe('a re-pin of a team Tournament to a pair whose defaults hold survivor with best-of 3', () => {
  const ROW = on('team');
  const REPIN = {
    justification: 'The club format applies from today.',
    confirm: 'sabre',
    expected: expectedOf(ROW),
    rulesetCode: 'custom_club',
  };
  const HOLDING = clubSeeding({ teamSwap: SURVIVOR, bestOf: { finals: 3 } });

  it('is not refused, and stores the rule', async () => {
    const h = harness(ROW, HOLDING);
    await h.svc.repinTournamentRuleset('t1', REPIN as never, 'u1');
    expect(formatOf(h)).toMatchObject({ teamSwap: SURVIVOR, bestOf: { finals: 3 } });
  });

  it('gives its bouts no survivor key, in every phase: the rule is never in force', async () => {
    const h = harness(ROW, HOLDING);
    await h.svc.repinTournamentRuleset('t1', REPIN as never, 'u1');
    const stored = parseMatchFormatConfig(formatOf(h));
    for (const [phaseType, matchNumberLabel] of [
      ['pool', 'M1'],
      ['single_elim', 'M1'],
      ['single_elim', 'F'],
    ] as const) {
      const bout = { phaseType, matchNumberLabel, redTeamSize: 3, blueTeamSize: 3 };
      expect(computeMatchFormatScore(bout, [], stored)).not.toHaveProperty('survivor');
    }
  });
});
