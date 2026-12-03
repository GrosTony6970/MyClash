/**
 * The swap rule through the settings PATCH, the move of a pair and the re-pin (slice 3 plan, calls
 * 3, 6 and 8; ruling 1288). A PATCH sends the leaves that changed and null removes the rule; the
 * merged format is judged, never the PATCH alone. Ruling 1288 (a points rule on venues) is asked
 * for a team Tournament only: an individual Tournament never shows the rule, so it must never be
 * blocked by it. The kind is read strictly: a row that does not carry it is not an individual one.
 *
 * Over the REAL `updateTournament` and re-pin (`rules-write.fixtures.ts`).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as MatchRuleset from '../phases/match-ruleset';
import { writesTo } from '../../common/testing/supabase-chain';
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

const POINTS = { count: 'points', every: 5, who: 'together' };
const SECONDS = { count: 'seconds', every: 30, who: 'together' };
const EXCHANGES = { count: 'exchanges', every: 3, who: 'alternating' };

/** A TF_v1 Tournament of `kind` storing `format` on top of the organiser's own. */
const on = (kind: 'team' | 'individual', format: Row = {}): Row => ({
  ...ON_TF_1_0_0,
  entrant_kind: kind,
  ruleset_config: { ...OWN, matchFormat: { ...OWN.matchFormat, ...format } },
});
const TEAM = on('team');

/** The PATCH of `format` onto `row`'s match format. */
const sendFormat = (format: Row, over: Row = {}) =>
  ({ rulesetConfig: { matchFormat: format }, ...over }) as never;

async function saved(row: Row, body: never, custom = {}) {
  const h = harness(row, custom);
  await h.svc.updateTournament('t1', body, 'u1');
  return h;
}

/** The refusal of `body` on `row`, and whether anything reached the Tournament. */
async function refused(row: Row, body: never) {
  const h = harness(row);
  const answer = await refusal(h.svc.updateTournament('t1', body, 'u1'));
  return { ...answer, writes: writesTo(h.db, 'tournaments') };
}

const formatOf = (h: { settings(): Record<string, Record<string, unknown>> | undefined }) =>
  h.settings()?.['matchFormat'];

beforeEach(() => {
  vi.clearAllMocks();
  assertOrgRole.mockResolvedValue(undefined);
});

describe('a PATCH of the swap rule', () => {
  it('stores a whole rule', async () => {
    const h = await saved(TEAM, sendFormat({ teamSwap: POINTS }));
    expect(formatOf(h)?.['teamSwap']).toEqual(POINTS);
  });

  it('changes only `every` when it alone is sent onto a stored rule', async () => {
    const h = await saved(
      on('team', { teamSwap: SECONDS }),
      sendFormat({ teamSwap: { every: 60 } }),
    );
    expect(formatOf(h)?.['teamSwap']).toEqual({ ...SECONDS, every: 60 });
  });

  it('removes the rule on null: the written JSON holds no key', async () => {
    const h = await saved(on('team', { teamSwap: SECONDS }), sendFormat({ teamSwap: null }));
    expect(formatOf(h)).toBeDefined();
    expect(JSON.stringify(h.written())).not.toContain('teamSwap');
  });

  it('answers a null onto no rule with the format as it was', async () => {
    const h = await saved(TEAM, sendFormat({ teamSwap: null }));
    expect(formatOf(h)).toEqual(OWN.matchFormat);
    expect(JSON.stringify(h.written())).not.toContain('teamSwap');
  });

  it("refuses `every` alone onto no rule, in the engine's words, and writes nothing", async () => {
    const { status, body, writes } = await refused(TEAM, sendFormat({ teamSwap: { every: 60 } }));
    expect(status).toBe(400);
    expect(String(body['message'])).toMatch(/expected one of/);
    expect(writes).toEqual([]);
  });

  it('refuses an `every` past the bound of the stored count, and writes nothing', async () => {
    const row = on('team', { teamSwap: EXCHANGES });
    const { status, body, writes } = await refused(row, sendFormat({ teamSwap: { every: 60 } }));
    expect(status).toBe(400);
    expect(body['message']).toBe('every must be 1 to 50 exchanges');
    expect(writes).toEqual([]);
  });

  it('refuses one team at a time on points', async () => {
    const rule = { ...POINTS, who: 'alternating' };
    const { status, body } = await refused(TEAM, sendFormat({ teamSwap: rule }));
    expect(status).toBe(400);
    expect(body['message']).toBe('one team at a time counts exchanges or seconds, not points');
  });
});

describe('ruling 1288 on a team Tournament: a points rule on venues', () => {
  const SWAP_POINTS_WITH_VENUES = { code: 'swap_points_with_venues' };

  it('refuses a points rule sent onto a venues Tournament', async () => {
    const row = on('team', { scoringUnit: 'venues' });
    const { status, body, writes } = await refused(row, sendFormat({ teamSwap: POINTS }));
    expect(status).toBe(400);
    expect(body).toMatchObject(SWAP_POINTS_WITH_VENUES);
    expect(writes).toEqual([]);
  });

  it('refuses venues sent alone onto a stored points rule: the merge is judged', async () => {
    const row = on('team', { teamSwap: POINTS });
    const { status, body } = await refused(row, sendFormat({ scoringUnit: 'venues' }));
    expect(status).toBe(400);
    expect(body).toMatchObject(SWAP_POINTS_WITH_VENUES);
  });

  it.each([
    ['exchanges', EXCHANGES],
    ['seconds', SECONDS],
  ])('takes a %s rule on a venues Tournament', async (_count, rule) => {
    const h = await saved(on('team', { scoringUnit: 'venues' }), sendFormat({ teamSwap: rule }));
    expect(formatOf(h)).toMatchObject({ scoringUnit: 'venues', teamSwap: rule });
  });

  it('judges a PATCH that switches to team under the new kind', async () => {
    const row = on('individual', { teamSwap: POINTS });
    const body = sendFormat({ scoringUnit: 'venues' }, { entrantKind: 'team' });
    const { status, body: answer } = await refused(row, body);
    expect(status).toBe(400);
    expect(answer).toMatchObject(SWAP_POINTS_WITH_VENUES);
  });
});

describe('an individual Tournament holding a rule (call 8)', () => {
  it("takes venues over a club's points rule, and keeps the rule as stored", async () => {
    const row = {
      ...ON_CLUB_1_0_0,
      entrant_kind: 'individual',
      ruleset_config: { matchFormat: { pointCap: 7, teamSwap: POINTS } },
    };
    const h = await saved(row, sendFormat({ scoringUnit: 'venues' }), CLUB);
    expect(formatOf(h)).toMatchObject({ scoringUnit: 'venues', teamSwap: POINTS });
  });
});

describe('the kind is read strictly', () => {
  it('throws on a row that does not carry entrant_kind, rather than read it as individual', async () => {
    const noKind: Row = { ...ON_TF_1_0_0 };
    delete noKind['entrant_kind'];
    const h = harness(noKind);
    await expect(h.svc.updateTournament('t1', { name: 'Épée' } as never, 'u1')).rejects.toThrow(
      "The Tournament's kind was not read",
    );
    expect(writesTo(h.db, 'tournaments')).toEqual([]);
  });
});

/** The club ruleset whose 1.0.1 (the version a move takes) seeds `format` on top of its own. */
const clubSeeding = (format: Row) => ({
  ...CLUB,
  versions: CLUB.versions.map((version) => ({
    ...version,
    match_format_defaults: { ...version.match_format_defaults, ...format },
  })),
});

/**
 * TF_v1 as the super admin set it in its own editor: its stored settings (`tf_config`) hold `rule`,
 * so its defaults do (`resolveRulesetConfigDefaults`).
 */
const TF_HOLDING = (rule: Row) => ({
  rulesets: [{ code: 'TF_v1', is_system: true, tf_config: { matchFormat: { teamSwap: rule } } }],
});
const TO_1_1_0 = { rulesetVersion: '1.1.0' } as never;

describe('a move of the pair', () => {
  const HOLDING = on('team', { teamSwap: SECONDS });

  it("to another pair takes that pair's rule", async () => {
    const h = await saved(
      HOLDING,
      { rulesetCode: 'custom_club' } as never,
      clubSeeding({ teamSwap: EXCHANGES }),
    );
    expect(formatOf(h)?.['teamSwap']).toEqual(EXCHANGES);
  });

  it('to another pair holding none leaves none', async () => {
    const h = await saved(HOLDING, { rulesetCode: 'custom_club' } as never, CLUB);
    expect(formatOf(h)).toBeDefined();
    expect(formatOf(h)).not.toHaveProperty('teamSwap');
  });

  it("to a built-in's other version keeps the Tournament's rule", async () => {
    const h = await saved(HOLDING, { rulesetVersion: '1.1.0' } as never);
    expect(formatOf(h)?.['teamSwap']).toEqual(SECONDS);
  });

  it("with no rule, to a built-in's other version holding one, leaves none", async () => {
    const h = await saved(TEAM, TO_1_1_0, TF_HOLDING(POINTS));
    expect(formatOf(h)).toMatchObject({ pointCap: 7 });
    expect(formatOf(h)).not.toHaveProperty('teamSwap');
  });

  it("with no rule on venues, to a built-in's other version holding a points rule, stores no pair", async () => {
    const VENUES = on('team', { scoringUnit: 'venues' });
    const h = await saved(VENUES, TO_1_1_0, TF_HOLDING(POINTS));
    expect(formatOf(h)).toMatchObject({ scoringUnit: 'venues' });
    expect(formatOf(h)).not.toHaveProperty('teamSwap');
  });

  it('with no rule on venues, and a format sent with the version move, is not refused', async () => {
    const VENUES = on('team', { scoringUnit: 'venues' });
    const move = sendFormat({ pointCap: 8 }, TO_1_1_0);
    const h = await saved(VENUES, move, TF_HOLDING(POINTS));
    expect(formatOf(h)).toMatchObject({ scoringUnit: 'venues', pointCap: 8 });
    expect(formatOf(h)).not.toHaveProperty('teamSwap');
  });

  it("from a row with no match format, to a built-in's other version, takes its rule", async () => {
    const h = await saved({ ...TEAM, ruleset_config: {} }, TO_1_1_0, TF_HOLDING(POINTS));
    expect(formatOf(h)?.['teamSwap']).toEqual(POINTS);
  });

  it("with venues sent, onto a club pair's points rule, is refused on a team Tournament", async () => {
    const h = harness(TEAM, clubSeeding({ teamSwap: POINTS }));
    const move = sendFormat({ scoringUnit: 'venues' }, { rulesetCode: 'custom_club' });
    const { status, body } = await refusal(h.svc.updateTournament('t1', move, 'u1'));
    expect(status).toBe(400);
    expect(body).toMatchObject({ code: 'swap_points_with_venues' });
    expect(writesTo(h.db, 'tournaments')).toEqual([]);
  });
});

describe("a re-pin of a team Tournament with no rule to a built-in's other version holding one", () => {
  const REPIN = {
    justification: 'The federation moved to 1.1.0.',
    confirm: 'sabre',
    expected: expectedOf(TEAM),
    rulesetCode: 'TF_v1',
    rulesetVersion: '1.1.0',
  };

  it('stores none, and lists no swap rule change', async () => {
    const h = harness(TEAM, TF_HOLDING(SECONDS));
    const { rulesetChange } = await h.svc.repinTournamentRuleset('t1', REPIN as never, 'u1');
    expect(formatOf(h)).toMatchObject({ pointCap: 7 });
    expect(formatOf(h)).not.toHaveProperty('teamSwap');
    expect(rulesetChange.changes.map((change) => change.path)).toEqual(['engine']);
  });

  it('nor does its preview list one', async () => {
    const h = harness(TEAM, TF_HOLDING(SECONDS));
    const { rulesetCode, rulesetVersion } = REPIN;
    const preview = await h.svc.previewRepinBucketDiff('t1', { rulesetCode, rulesetVersion }, 'u1');
    expect(preview.changes.map((change) => change.path)).toEqual(['engine']);
  });
});

// No check runs on a re-pin: it carries no patch. These cases guard that none is added.
describe('a re-pin of an individual Tournament', () => {
  // A club row stored before the check holds both (a seed is stored unchecked).
  const BOTH = clubSeeding({ teamSwap: POINTS, scoringUnit: 'venues' });
  const ROW = on('individual');
  const REPIN = {
    justification: 'The club format applies from today.',
    confirm: 'sabre',
    expected: expectedOf(ROW),
    rulesetCode: 'custom_club',
  };

  it('to a pair whose seed holds a points rule on venues is not refused', async () => {
    const h = harness(ROW, BOTH);
    await h.svc.repinTournamentRuleset('t1', REPIN as never, 'u1');
    expect(formatOf(h)).toMatchObject({ teamSwap: POINTS, scoringUnit: 'venues' });
  });

  it('nor is its preview', async () => {
    const h = harness(ROW, BOTH);
    const preview = h.svc.previewRepinBucketDiff('t1', { rulesetCode: 'custom_club' }, 'u1');
    await expect(preview).resolves.toMatchObject({ toCode: 'custom_club' });
  });
});
