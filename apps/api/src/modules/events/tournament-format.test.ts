/**
 * A Tournament's format through its save (`tournament-format.ts`, migration 0313).
 *
 * The story: Marie's Longsword Tournament has 40 Fighters. She sets two pool rounds, 24 go on. The
 * shape of the format is the schema's (400); the save refuses a change that a drawn round or a
 * started bout of round 2 has settled (409); a team Tournament keeps one round.
 */
import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as MatchRuleset from '../phases/match-ruleset';
import { selectsFor, writesTo } from '../../common/testing/supabase-chain';
import { assertOrgRole, harness, ON_TF_1_0_0, refusal, type Row } from './rules-write.fixtures';
import { tournamentFormatSchema } from './tournament-format';

vi.mock('../phases/match-ruleset', async (original) => ({
  ...(await original<typeof MatchRuleset>()),
  restampUnstartedMatches: vi.fn(() => Promise.resolve()),
}));

const TWO = { poolRounds: 2, cuts: [{ goOn: 24, by: 'overall' }], ranking: 'stage-first' };
const THREE = {
  poolRounds: 3,
  cuts: [
    { goOn: 24, by: 'overall' },
    { goOn: 12, by: 'by-pool-place' },
  ],
  ranking: 'last-round',
};
const STORED: Row = { ...ON_TF_1_0_0, entrant_kind: 'individual', format_json: TWO };

const ROUND_1 = { id: 'ph-1', tournament_id: 't1', type: 'pool', round: 1, drawn_at: null };
const round2 = (drawnAt: string | null) => ({
  id: 'ph-2',
  tournament_id: 't1',
  type: 'pool',
  round: 2,
  drawn_at: drawnAt,
});
const bout = (status: string) => ({ id: `m-${status}`, phase_id: 'ph-2', status });

beforeEach(() => {
  vi.clearAllMocks();
  assertOrgRole.mockResolvedValue(undefined);
});

describe('the schema', () => {
  it.each([
    ['one round', { poolRounds: 1, cuts: [], ranking: 'last-round' }],
    ['two rounds', TWO],
    ['three rounds', THREE],
    ['everyone goes on', { ...TWO, cuts: [{ goOn: null, by: 'overall' }] }],
  ])('takes %s', (_, format) => {
    expect(tournamentFormatSchema.safeParse(format).success).toBe(true);
  });

  it.each([
    ['a cut short', { ...TWO, cuts: [] }],
    ['a cut too many', { ...TWO, poolRounds: 1 }],
    ['four rounds', { ...THREE, poolRounds: 4 }],
    ['one who goes on', { ...TWO, cuts: [{ goOn: 1, by: 'overall' }] }],
    ['501 who go on', { ...TWO, cuts: [{ goOn: 501, by: 'overall' }] }],
    [
      'more going on to round 3 than fought round 2',
      { ...THREE, cuts: [THREE.cuts[0], { goOn: 30, by: 'overall' }] },
    ],
    ['an unknown key', { ...TWO, levels: true }],
  ])('refuses %s', (_, format) => {
    expect(tournamentFormatSchema.safeParse(format).success).toBe(false);
  });
});

describe('the save', () => {
  it('stores two rounds on a Tournament that had none, and reads its pool rounds to judge', async () => {
    const h = harness({ ...ON_TF_1_0_0, entrant_kind: 'individual' });

    await h.svc.updateTournament('t1', { format: TWO } as never, 'u1');

    expect(writesTo(h.db, 'tournaments').map((w) => w.row)).toEqual([
      expect.objectContaining({ format_json: TWO }),
    ]);
    expect(selectsFor(h.db.from, 'phases')).toContain('id, round, drawn_at, config_json');
  });

  it('writes no format when the save sends none', async () => {
    const h = harness(STORED);

    await h.svc.updateTournament('t1', { name: 'Longsword Open' } as never, 'u1');

    expect(writesTo(h.db, 'tournaments')[0]?.row).not.toHaveProperty('format_json');
  });

  it('changes the cut while round 2 is prepared and not drawn', async () => {
    const h = harness(STORED, {}, { phases: { rows: [ROUND_1, round2(null)] } });
    const fewer = { ...TWO, cuts: [{ goOn: 16, by: 'by-pool-place' }] };

    await h.svc.updateTournament('t1', { format: fewer } as never, 'u1');

    expect(writesTo(h.db, 'tournaments')[0]?.row).toMatchObject({ format_json: fewer });
  });

  it('refuses a change of the cut once round 2 is drawn, and writes nothing', async () => {
    const h = harness(STORED, {}, { phases: { rows: [ROUND_1, round2('2026-12-15T13:00:00Z')] } });

    const { status, body } = await refusal(
      h.svc.updateTournament(
        't1',
        { format: { ...TWO, cuts: [{ goOn: 16, by: 'overall' }] } } as never,
        'u1',
      ),
    );

    expect(status).toBe(409);
    expect(body).toMatchObject({ code: 'format_round_drawn', round: 1 });
    expect(writesTo(h.db, 'tournaments')).toEqual([]);
  });

  it('changes the card once round 2 is drawn, while none of its bouts started', async () => {
    const h = harness(
      STORED,
      {},
      {
        phases: { rows: [ROUND_1, round2('2026-12-15T13:00:00Z')] },
        matches: { rows: [bout('scheduled')] },
      },
    );

    await h.svc.updateTournament(
      't1',
      { format: { ...TWO, ranking: 'score-first' } } as never,
      'u1',
    );

    expect(writesTo(h.db, 'tournaments')[0]?.row).toMatchObject({
      format_json: { ...TWO, ranking: 'score-first' },
    });
  });

  it.each(['running', 'paused', 'completed'])(
    'refuses a change of the card once a bout of round 2 is %s, and writes nothing',
    async (status) => {
      const h = harness(
        STORED,
        {},
        {
          phases: { rows: [ROUND_1, round2('2026-12-15T13:00:00Z')] },
          matches: { rows: [bout('scheduled'), bout(status)] },
        },
      );

      const { status: code, body } = await refusal(
        h.svc.updateTournament('t1', { format: { ...TWO, ranking: 'score-first' } } as never, 'u1'),
      );

      expect(code).toBe(409);
      expect(body).toMatchObject({ code: 'ranking_card_settled' });
      expect(writesTo(h.db, 'tournaments')).toEqual([]);
    },
  );

  it('refuses two rounds on a team Tournament, and writes nothing', async () => {
    const h = harness({ ...ON_TF_1_0_0, entrant_kind: 'team', team_default_size: 3 });

    const error = await h.svc.updateTournament('t1', { format: TWO } as never, 'u1').then(
      () => null,
      (e: unknown) => e,
    );

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: 'entrant_kind_field',
      field: 'format',
    });
    expect(writesTo(h.db, 'tournaments')).toEqual([]);
  });

  it('clears the format of a Tournament switched to team', async () => {
    const h = harness(STORED);

    await h.svc.updateTournament('t1', { entrantKind: 'team', teamDefaultSize: 3 } as never, 'u1');

    expect(writesTo(h.db, 'tournaments')[0]?.row).toMatchObject({
      entrant_kind: 'team',
      format_json: null,
    });
  });
});
