/**
 * A move of a Tournament's ruleset pair pins the version it moves to, as a create does (wizard
 * plan, S1): the plain save before any bout, and the audited re-pin. The flag closes the version in
 * the ruleset editor and shows in its history. The freeze runs once the row is written, so a freeze
 * that fails is reported and the move still answers.
 *
 * The harness: `rules-write.fixtures.ts`. The club ruleset's offered version is 1.0.1.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { captureApiException } from '../../common/observability/sentry';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  mockSupabase,
  scopedTo,
  writesTo,
  type ChainResult,
} from '../../common/testing/supabase-chain';
import type * as MatchRuleset from '../phases/match-ruleset';
import { freezeRulesetVersion } from './ruleset-defaults';
import {
  assertOrgRole,
  CLUB,
  expectedOf,
  harness,
  ON_CLUB_1_0_0,
  ON_TF_1_0_0,
} from './rules-write.fixtures';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));
vi.mock('../phases/match-ruleset', async (original) => ({
  ...(await original<typeof MatchRuleset>()),
  restampUnstartedMatches: vi.fn(() => Promise.resolve()),
}));

type Harness = ReturnType<typeof harness>;

/** What the freeze wrote, and the version it was for. */
const frozen = (db: Harness['db']) =>
  writesTo(db, 'custom_ruleset_versions').map((write) => ({
    row: write.row,
    ruleset: scopedTo(write, 'custom_ruleset_id'),
    version: scopedTo(write, 'version'),
  }));
const FROZEN_1_0_1 = [{ row: { is_frozen: true }, ruleset: 'cr-club', version: '1.0.1' }];

const save = ({ svc }: Harness, dto: object) => svc.updateTournament('t1', dto as never, 'u1');
const repinToClub = ({ svc }: Harness) =>
  svc.repinTournamentRuleset(
    't1',
    {
      rulesetCode: 'custom_club',
      justification: 'The club plays its own rules from today.',
      confirm: 'sabre',
      expected: expectedOf(ON_TF_1_0_0),
    } as never,
    'u1',
  );

beforeEach(() => {
  vi.clearAllMocks();
  quietFailedCalls();
  assertOrgRole.mockResolvedValue(undefined);
});

describe('the version a ruleset move pins is frozen', () => {
  it('by the plain save, to another code', async () => {
    const opened = harness(ON_TF_1_0_0, CLUB);
    await save(opened, { rulesetCode: 'custom_club' });
    expect(frozen(opened.db)).toEqual(FROZEN_1_0_1);
  });

  it('by the plain save, to the other version of the same club ruleset', async () => {
    const opened = harness(ON_CLUB_1_0_0, CLUB);
    await save(opened, { rulesetVersion: '1.0.1' });
    expect(frozen(opened.db)).toEqual(FROZEN_1_0_1);
  });

  it('by the audited re-pin', async () => {
    const opened = harness(ON_TF_1_0_0, CLUB);
    await repinToClub(opened);
    expect(frozen(opened.db)).toEqual(FROZEN_1_0_1);
  });

  it('never by the preview of a re-pin, a save that keeps the pair, or a move to a built-in', async () => {
    const preview = harness(ON_TF_1_0_0, CLUB);
    await preview.svc.previewRepinBucketDiff('t1', { rulesetCode: 'custom_club' }, 'u1');
    expect(frozen(preview.db)).toEqual([]);

    const kept = harness(ON_CLUB_1_0_0, CLUB);
    await save(kept, { name: 'Sabre Open' });
    expect(frozen(kept.db)).toEqual([]);

    const builtIn = harness(ON_CLUB_1_0_0, CLUB);
    await save(builtIn, { rulesetCode: 'TF_v1', rulesetVersion: '1.1.0' });
    expect(frozen(builtIn.db)).toEqual([]);
  });
});

describe('a freeze that fails', () => {
  const FETCH_FAILED = { code: '', message: 'TypeError: fetch failed' };
  const CLUB_ROW = { data: { id: 'cr-club', is_system: false }, error: null };
  const reports = () =>
    vi
      .mocked(captureApiException)
      .mock.calls.map(([fault, at]) => [(fault as Error).message, (at as { door: string }).door]);
  const freeze = (ruleset: ChainResult, versions: ChainResult) =>
    freezeRulesetVersion(
      mockSupabase({ custom_rulesets: ruleset, custom_ruleset_versions: versions }) as never,
      'custom_club',
      '1.0.1',
    );

  it('on the write of the flag is reported, never thrown', async () => {
    await freeze(CLUB_ROW, { data: null, error: FETCH_FAILED });
    expect(reports()).toEqual([
      ['the write of custom_ruleset_versions: no code', 'events/ruleset-freeze'],
    ]);
  });

  it('on the read of the ruleset is reported, never read as "a built-in"', async () => {
    await freeze({ data: null, error: FETCH_FAILED }, { data: null, error: null });
    expect(reports()).toEqual([['the read of custom_rulesets: no code', 'events/ruleset-freeze']]);
  });
});
