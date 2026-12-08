/**
 * Turning a series of duels on is a rules change like any Pool key (slice 6 plan, call 22; the T3
 * review): Lyon and Paris fought their first Pool bout, then the organiser turns duels on. The
 * save is refused with `rules_change_needs_audit`, the Pools' duels locked; before any bout it is
 * taken. A taken save gives the bouts not yet started the new copy (correction 19); a bout started
 * keeps its own (the database's stamp, proven by `scripts/lib/match-rules-probe.mjs`).
 *
 * Over the REAL `updateTournament`, the real fingerprint and seeded tables (`rules-write.fixtures`).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { restampUnstartedMatches } from '../phases/match-ruleset';
import type * as MatchRuleset from '../phases/match-ruleset';
import { writesTo } from '../../common/testing/supabase-chain';
import { assertOrgRole, harness, ON_TF_1_0_0, refusal, type Row } from './rules-write.fixtures';

vi.mock('../phases/match-ruleset', async (original) => ({
  ...(await original<typeof MatchRuleset>()),
  restampUnstartedMatches: vi.fn(() => Promise.resolve()),
}));

beforeEach(() => {
  vi.clearAllMocks();
  assertOrgRole.mockResolvedValue(undefined);
});

const TEAM: Row = { ...ON_TF_1_0_0, entrant_kind: 'team' };
const DUELS = {
  pool: { count: 3, fightAll: true },
  bracket: { count: 3, fightAll: false },
  finals: { count: 3, fightAll: false },
};
const TURN_ON = { rulesetConfig: { matchFormat: { teamDuels: DUELS } } } as never;
const POOL = { id: 'p1', type: 'pool', tournament_id: 't1' };
const poolBout = (status: string) => ({
  phases: { rows: [POOL] },
  matches: { rows: [{ id: 'm1', phase_id: 'p1', status, match_number_label: null }] },
});

const restamped = () => vi.mocked(restampUnstartedMatches).mock.calls.map((call) => call[1]);
const rulesWrites = (h: ReturnType<typeof harness>) =>
  writesTo(h.db, 'tournaments').filter((w) => 'ruleset_config' in (w.row as Row));

describe('turning duels on', () => {
  // A bout running is started as much as one completed (B11b review, minor 4).
  it.each(['completed', 'running'])(
    'after a Pool bout %s: needs the audit, the Pools’ duels locked; nothing written',
    async (status) => {
      const h = harness(TEAM, {}, poolBout(status));
      const refused = await refusal(h.svc.updateTournament('t1', TURN_ON, 'u1'));
      const body = refused.body;
      expect(refused.status).toBe(403);
      expect(body['code']).toBe('rules_change_needs_audit');
      // No duels before: the change has no `before` (absent on the wire).
      expect(body['changes']).toEqual([
        { path: 'matchFormat.teamDuels.pool', after: DUELS.pool, locked: true },
        { path: 'matchFormat.teamDuels.bracket', after: DUELS.bracket, locked: false },
        { path: 'matchFormat.teamDuels.finals', after: DUELS.finals, locked: false },
      ]);
      expect(rulesWrites(h)).toEqual([]);
      expect(restamped()).toEqual([]);
    },
  );

  it('before any bout: taken, the series stored whole, and the bouts not started re-copied', async () => {
    const h = harness(TEAM, {}, poolBout('scheduled'));
    await h.svc.updateTournament('t1', TURN_ON, 'u1');
    expect(h.settings()?.['matchFormat']?.['teamDuels']).toEqual(DUELS);
    expect(restamped()).toEqual(['t1']);
  });
});
