/**
 * A move to another ruleset drops a Tournament's series of duels (6a closing review part 3, M4;
 * correction 20): a move that does not keep the stored settings takes the new pair's
 * (`settingsAfterMove`), and no ruleset holds duels (call 21). Lyon and Paris's Tournament holds
 * three duels per phase; the organiser moves it to the club's ruleset. The PATCH of a draft writes
 * no duels; the re-pin's preview lists the three duels paths, which the screen words "Duels
 * (pools)", "Duels (bracket)", "Duels (finals)" (`common.rulesChange.path.teamDuels*`), so the
 * organiser sees they go before confirming (UNVERIFIED 6b-3).
 *
 * Over the REAL `updateTournament` and re-pin preview (`rules-write.fixtures.ts`).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as MatchRuleset from '../phases/match-ruleset';
import { assertOrgRole, CLUB, harness, ON_TF_1_0_0, OWN, type Row } from './rules-write.fixtures';

vi.mock('../phases/match-ruleset', async (original) => ({
  ...(await original<typeof MatchRuleset>()),
  restampUnstartedMatches: vi.fn(() => Promise.resolve()),
}));

beforeEach(() => {
  vi.clearAllMocks();
  assertOrgRole.mockResolvedValue(undefined);
});

const DUELS = {
  pool: { count: 3, fightAll: true },
  bracket: { count: 3, fightAll: false },
  finals: { count: 3, fightAll: false },
};
const WITH_DUELS: Row = {
  ...ON_TF_1_0_0,
  entrant_kind: 'team',
  ruleset_config: { ...OWN, matchFormat: { ...OWN.matchFormat, teamDuels: DUELS } },
};

describe('a move of a duel Tournament to another ruleset', () => {
  it('writes no duels on a draft: the new pair’s settings', async () => {
    const h = harness(WITH_DUELS, CLUB);
    await h.svc.updateTournament('t1', { rulesetCode: 'custom_club' } as never, 'u1');
    expect(h.settings()).toBeDefined();
    expect(JSON.stringify(h.settings())).not.toContain('teamDuels');
  });

  it('lists the three duels paths in the re-pin’s preview', async () => {
    const h = harness({ ...WITH_DUELS, status: 'running' }, CLUB);
    const preview = await h.svc.previewRepinBucketDiff('t1', { rulesetCode: 'custom_club' }, 'u1');
    const paths = preview.changes.map((change) => change.path);
    expect(paths).toEqual(
      expect.arrayContaining([
        'matchFormat.teamDuels.pool',
        'matchFormat.teamDuels.bracket',
        'matchFormat.teamDuels.finals',
      ]),
    );
    expect(preview.changes.find((c) => c.path === 'matchFormat.teamDuels.pool')).toMatchObject({
      before: DUELS.pool,
      locked: true,
    });
  });
});
