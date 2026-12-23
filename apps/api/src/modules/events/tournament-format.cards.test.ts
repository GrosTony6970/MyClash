/**
 * A Tournament's format with its start and its ending (S3, Task 3; spec "Format save", ruling 66):
 * the save keeps the phases that exist, a team runs its three cards, a Tournament is created with
 * a format, and the Tournament's read says which phases exist and whether its bracket started.
 *
 * The story: Marie's Tournament is "Pools, then single elimination". Its bracket is generated.
 * She picks "Pools only": refused while the bracket is there. Its pool size alone is a save.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_FORMAT, withCard, type TournamentFormat } from '@myclash/types/tournament-format';
import type * as MatchRuleset from '../phases/match-ruleset';
import { selectsFor, writesTo } from '../../common/testing/supabase-chain';
import { assertOrgRole as assertCreateRole, seedHarness } from './create-tournament.fixtures';
import { assertOrgRole, harness, ON_TF_1_0_0, refusal, type Row } from './rules-write.fixtures';

vi.mock('../phases/match-ruleset', async (original) => ({
  ...(await original<typeof MatchRuleset>()),
  restampUnstartedMatches: vi.fn(() => Promise.resolve()),
}));

const POOLS_SINGLE = withCard(DEFAULT_FORMAT, 'pools-single');
const POOLS_ONLY = withCard(DEFAULT_FORMAT, 'pools-only');
const POOLS_DOUBLE = withCard(DEFAULT_FORMAT, 'pools-double');
const BRACKET_ONLY = withCard(DEFAULT_FORMAT, 'bracket-only');
const STORED: Row = { ...ON_TF_1_0_0, entrant_kind: 'individual', format_json: POOLS_SINGLE };
const TEAM: Row = { ...ON_TF_1_0_0, entrant_kind: 'team', team_default_size: 3, format_json: null };

const POOL_PHASE = { id: 'ph-pool', tournament_id: 't1', type: 'pool', round: 1, drawn_at: null };
const BRACKET = { id: 'ph-bracket', tournament_id: 't1', type: 'single_elim', round: 1 };
const bout = (status: string) => ({ id: `m-${status}`, phase_id: 'ph-bracket', status });

beforeEach(() => {
  vi.clearAllMocks();
  assertOrgRole.mockResolvedValue(undefined);
  assertCreateRole.mockResolvedValue(undefined);
});

describe('the save of a format with its start and ending', () => {
  it('refuses a format that drops the bracket, naming it and whether it started; writes nothing', async () => {
    const h = harness(
      STORED,
      {},
      { phases: { rows: [POOL_PHASE, BRACKET] }, matches: { rows: [bout('scheduled')] } },
    );

    const { status, body } = await refusal(
      h.svc.updateTournament('t1', { format: POOLS_ONLY } as never, 'u1'),
    );

    expect(status).toBe(409);
    expect(body).toMatchObject({
      reason: 'format_drops_phase',
      phase: 'single_elim',
      phaseId: 'ph-bracket',
      started: false,
    });
    expect(selectsFor(h.db.from, 'phases')).toContain('id, type');
    expect(writesTo(h.db, 'tournaments')).toEqual([]);
  });

  // Claude reads the sentence out: it says what the Tournament has, and no code word.
  it.each([
    [
      'single_elim',
      { format: POOLS_ONLY },
      'a bracket, so its format keeps it: delete the bracket first.',
    ],
    [
      'double_elim',
      { format: POOLS_ONLY },
      'a bracket, so its format keeps it: delete the bracket first.',
    ],
    ['pool', { format: BRACKET_ONLY }, 'Pools, so its format keeps them: delete the Pools first.'],
    [
      'swiss',
      { format: POOLS_ONLY },
      'Swiss rounds, so its format keeps them: delete the Swiss rounds first.',
    ],
  ])('says in words that it has a %s phase', async (type, save, words) => {
    const h = harness(
      STORED,
      {},
      { phases: { rows: [{ id: 'ph-1', tournament_id: 't1', type }] }, matches: { rows: [] } },
    );

    const { body } = await refusal(h.svc.updateTournament('t1', save as never, 'u1'));

    expect(body).toMatchObject({
      reason: 'format_drops_phase',
      phase: type,
      message: `This Tournament has ${words}`,
    });
  });

  it('says the bracket started once one of its bouts runs', async () => {
    const h = harness(
      STORED,
      {},
      { phases: { rows: [BRACKET] }, matches: { rows: [bout('scheduled'), bout('running')] } },
    );

    const { body } = await refusal(
      h.svc.updateTournament('t1', { format: POOLS_DOUBLE } as never, 'u1'),
    );

    expect(body).toMatchObject({ reason: 'format_drops_phase', started: true });
  });

  it('takes "Pools only" when the Tournament has no bracket', async () => {
    const h = harness(STORED, {}, { phases: { rows: [POOL_PHASE] } });

    await h.svc.updateTournament('t1', { format: POOLS_ONLY } as never, 'u1');

    expect(writesTo(h.db, 'tournaments')[0]?.row).toMatchObject({ format_json: POOLS_ONLY });
  });

  // Ruling 69: the Format tab repairs a damaged format by saving a new one over it.
  it('replaces a damaged stored format with the one sent, even the default', async () => {
    const h = harness({ ...STORED, format_json: { poolRounds: 9 } }, {}, { phases: { rows: [] } });

    await h.svc.updateTournament('t1', { format: DEFAULT_FORMAT } as never, 'u1');

    expect(writesTo(h.db, 'tournaments')[0]?.row).toMatchObject({ format_json: DEFAULT_FORMAT });
  });

  it.each([
    ['the pool size', { poolSize: 6 }],
    ['the bracket size', { bracketSize: 16 }],
  ])('saves %s alone', async (_, change: Partial<TournamentFormat>) => {
    const h = harness(STORED);
    const sent = { ...POOLS_SINGLE, ...change };

    await h.svc.updateTournament('t1', { format: sent } as never, 'u1');

    expect(writesTo(h.db, 'tournaments')[0]?.row).toMatchObject({ format_json: sent });
  });
});

describe('a team Tournament runs its three cards', () => {
  it('refuses a double elimination on the save, by its field (400)', async () => {
    const h = harness(TEAM);

    const { status, body } = await refusal(
      h.svc.updateTournament('t1', { format: POOLS_DOUBLE } as never, 'u1'),
    );

    expect(status).toBe(400);
    expect(body).toMatchObject({ code: 'entrant_kind_field', field: 'format' });
  });

  it('refuses a double elimination at the creation, by its field (400), never the CHECK', async () => {
    const { svc } = seedHarness();

    const { status, body } = await refusal(
      svc.createTournament(
        'e1',
        { slug: 's', name: 'T', entrantKind: 'team', format: POOLS_DOUBLE } as never,
        'u1',
      ),
    );

    expect(status).toBe(400);
    expect(body).toMatchObject({ field: 'format' });
  });

  it('a switch to team keeps "Pools only", and clears "Pools, then double elimination"', async () => {
    const keeps = harness({ ...STORED, format_json: POOLS_ONLY });
    await keeps.svc.updateTournament('t1', { entrantKind: 'team' } as never, 'u1');
    expect(writesTo(keeps.db, 'tournaments')[0]?.row).not.toHaveProperty('format_json');

    const clears = harness({ ...STORED, format_json: POOLS_DOUBLE });
    await clears.svc.updateTournament('t1', { entrantKind: 'team' } as never, 'u1');
    expect(writesTo(clears.db, 'tournaments')[0]?.row).toHaveProperty('format_json', null);
  });
});

describe('a Tournament created with a format', () => {
  it('stores the format it is sent, and none when it is sent none', async () => {
    const swiss = withCard(DEFAULT_FORMAT, 'swiss-single');
    const sent = seedHarness();
    await sent.svc.createTournament('e1', { slug: 's', name: 'T', format: swiss } as never, 'u1');
    expect(sent.inserted()?.['format_json']).toEqual(swiss);

    const none = seedHarness();
    await none.svc.createTournament('e1', { slug: 's', name: 'T' } as never, 'u1');
    expect(none.inserted()).toHaveProperty('format_json', null);
  });
});

describe("the Tournament's read", () => {
  it('names the types of its phases, and its bracket not started', async () => {
    const h = harness(
      STORED,
      {},
      { phases: { rows: [POOL_PHASE, BRACKET] }, matches: { rows: [bout('voided')] } },
    );

    const read = (await h.getTournament()) as Row;

    expect(read['phase_types']).toEqual(['pool', 'single_elim']);
    expect(read['bracket']).toEqual({ id: 'ph-bracket', type: 'single_elim', started: false });
    expect(selectsFor(h.db.from, 'phases')).toContain('id, type');
    expect(selectsFor(h.db.from, 'matches')).toContain('id');
  });

  it('says its bracket started, and no bracket when it has none', async () => {
    const started = harness(
      STORED,
      {},
      { phases: { rows: [BRACKET] }, matches: { rows: [bout('completed')] } },
    );
    expect(((await started.getTournament()) as Row)['bracket']).toMatchObject({ started: true });

    const none = harness(STORED, {}, { phases: { rows: [POOL_PHASE] } });
    const read = (await none.getTournament()) as Row;
    expect(read['bracket']).toBeNull();
    expect(read['phase_types']).toEqual(['pool']);
  });
});
