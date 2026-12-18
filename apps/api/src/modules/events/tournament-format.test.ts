/**
 * A Tournament's format through its save (`tournament-format.ts`, migration 0313).
 *
 * The story: Marie's Longsword Tournament has 40 Fighters. She sets two pool rounds, 24 go on. The
 * shape of the format is the schema's (400); the save refuses a change that a drawn round or a
 * started bout of round 2 has settled (409); a team Tournament keeps one round.
 */
import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_FORMAT, FORMAT_CARDS, withCard } from '@myclash/types/tournament-format';
import type * as MatchRuleset from '../phases/match-ruleset';
import { selectsFor, writesTo } from '../../common/testing/supabase-chain';
import { assertOrgRole, harness, ON_TF_1_0_0, refusal, type Row } from './rules-write.fixtures';
import { tournamentFormatSchema } from './tournament-format';

vi.mock('../phases/match-ruleset', async (original) => ({
  ...(await original<typeof MatchRuleset>()),
  restampUnstartedMatches: vi.fn(() => Promise.resolve()),
}));

/** What S3 added to a save: the start, the ending and the two sizes. */
const S3 = { start: 'pools', ending: 'single_elim', poolSize: null, bracketSize: null };
const TWO = { ...S3, poolRounds: 2, cuts: [{ goOn: 24, by: 'overall' }], ranking: 'stage-first' };
const THREE = {
  ...S3,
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
    ['one round', { ...S3, poolRounds: 1, cuts: [], ranking: 'last-round' }],
    ['two rounds', TWO],
    ['three rounds', THREE],
    ['everyone goes on', { ...TWO, cuts: [{ goOn: null, by: 'overall' }] }],
    ['sizes', { ...TWO, poolSize: 6, bracketSize: 16 }],
  ])('takes %s', (_, format) => {
    expect(tournamentFormatSchema.safeParse(format).success).toBe(true);
  });

  it('takes each card', () => {
    for (const { id } of FORMAT_CARDS) {
      expect(tournamentFormatSchema.safeParse(withCard(DEFAULT_FORMAT, id)).success).toBe(true);
    }
  });

  // S3: the rules of the start and the ending, said by their field (`formatIssues`).
  it.each([
    [
      'no start and no ending',
      { ...TWO, poolRounds: 1, cuts: [], start: 'none', ending: 'none' },
      'ending',
    ],
    ['two rounds of Swiss', { ...TWO, start: 'swiss' }, 'poolRounds'],
    ['a save with no start', { ...TWO, start: undefined }, 'start'],
    ['a pool size of 2', { ...TWO, poolSize: 2 }, 'poolSize'],
    ['a bracket of 257', { ...TWO, bracketSize: 257 }, 'bracketSize'],
  ])('refuses %s, by its field', (_, format, path) => {
    const parsed = tournamentFormatSchema.safeParse(format);
    expect(
      parsed.success ? null : parsed.error.issues.map((issue) => issue.path.join('.')),
    ).toEqual([path]);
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

// S2 part 3: after a round, 16 go Upper, 16 go Lower, and the Lower Pools have a way back.
describe('the schema of the levels', () => {
  const tiers = (back: unknown, lower: number | null = 16) => ({ lower, back });
  const cut = (goOn: number | null, t: unknown = null, by = 'overall') => ({ goOn, by, tiers: t });
  const three = (first: unknown, second: unknown) => ({ ...THREE, cuts: [first, second] });
  const pathOf = (format: unknown) => {
    const parsed = tournamentFormatSchema.safeParse(format);
    return parsed.success ? null : parsed.error.issues.map((issue) => issue.path.join('.'));
  };

  it('takes each way back, and reads a cut without tiers as tiers null', () => {
    for (const back of [{ way: 'places' }, { way: 'common' }, { way: 'seats', seats: 2 }]) {
      expect(pathOf({ ...TWO, cuts: [cut(16, tiers(back))] })).toBeNull();
    }
    expect(tournamentFormatSchema.parse(TWO).cuts[0]).toEqual({
      goOn: 24,
      by: 'overall',
      tiers: null,
    });
  });

  it.each([
    [
      'levels with everyone going on',
      { ...TWO, cuts: [cut(null, tiers({ way: 'places' }))] },
      'cuts.0.goOn',
    ],
    [
      'a Lower level of one',
      { ...TWO, cuts: [cut(16, tiers({ way: 'places' }, 1))] },
      'cuts.0.tiers.lower',
    ],
    [
      'seats 0',
      { ...TWO, cuts: [cut(16, tiers({ way: 'seats', seats: 0 }))] },
      'cuts.0.tiers.back.seats',
    ],
    [
      'round 3 above the Upper level, with places only',
      three(cut(16, tiers({ way: 'places' })), cut(17)),
      'cuts.1.goOn',
    ],
    [
      'round 3 above Upper and Lower, with one common table',
      three(cut(16, tiers({ way: 'common' }, 8)), cut(25)),
      'cuts.1.goOn',
    ],
    [
      'as many seats as round 3 has',
      three(cut(16, tiers({ way: 'seats', seats: 8 })), cut(8)),
      'cuts.0.tiers.back.seats',
    ],
    [
      'seats with everyone going on after them',
      three(cut(16, tiers({ way: 'seats', seats: 2 })), cut(null)),
      'cuts.0.tiers.back.seats',
    ],
  ])('refuses %s', (_, format, path) => {
    expect(pathOf(format)).toEqual([path]);
  });

  it('takes round 3 up to Upper and Lower with seats, and any number with Lower empty', () => {
    expect(pathOf(three(cut(16, tiers({ way: 'seats', seats: 2 }, 8)), cut(24)))).toBeNull();
    expect(pathOf(three(cut(16, tiers({ way: 'common' }, null)), cut(30)))).toBeNull();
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

  // S2 part 3: the levels are part of the cut, so they save, and they close with it.
  const WITH_TIERS = {
    ...TWO,
    cuts: [{ goOn: 24, by: 'overall', tiers: { lower: 16, back: { way: 'places' } } }],
  };

  it('saves a change of the levels alone', async () => {
    const h = harness(STORED, {}, { phases: { rows: [ROUND_1, round2(null)] } });

    await h.svc.updateTournament('t1', { format: WITH_TIERS } as never, 'u1');

    expect(writesTo(h.db, 'tournaments')[0]?.row).toMatchObject({ format_json: WITH_TIERS });
  });

  it('refuses a change of the levels once round 2 is drawn, and writes nothing', async () => {
    const h = harness(STORED, {}, { phases: { rows: [ROUND_1, round2('2026-12-15T13:00:00Z')] } });

    const { status, body } = await refusal(
      h.svc.updateTournament('t1', { format: WITH_TIERS } as never, 'u1'),
    );

    expect(status).toBe(409);
    expect(body).toMatchObject({ code: 'format_round_drawn', round: 1 });
    expect(writesTo(h.db, 'tournaments')).toEqual([]);
  });

  // Stored: seats 2 for the Lower level. Each save changes one part of the way back only.
  it.each([
    ['the way back', { way: 'places' }],
    ['the number of seats', { way: 'seats', seats: 3 }],
  ])('refuses a change of %s alone once round 2 is drawn', async (_, back) => {
    const withSeats = (b: unknown) => ({
      ...TWO,
      cuts: [{ goOn: 24, by: 'overall', tiers: { lower: 16, back: b } }],
    });
    const stored = { ...STORED, format_json: withSeats({ way: 'seats', seats: 2 }) };
    const h = harness(stored, {}, { phases: { rows: [ROUND_1, round2('2026-12-15T13:00:00Z')] } });

    const { status, body } = await refusal(
      h.svc.updateTournament('t1', { format: withSeats(back) } as never, 'u1'),
    );

    expect(status).toBe(409);
    expect(body).toMatchObject({ code: 'format_round_drawn', round: 1 });
  });

  it('the same format with tiers null is no change', async () => {
    const h = harness(STORED, {}, { phases: { rows: [ROUND_1, round2('2026-12-15T13:00:00Z')] } });
    const same = { ...TWO, cuts: [{ goOn: 24, by: 'overall', tiers: null }] };

    await h.svc.updateTournament('t1', { format: same } as never, 'u1');

    expect(writesTo(h.db, 'tournaments')[0]?.row ?? {}).not.toHaveProperty('format_json');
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

  it('saves two rounds on a team Tournament (ruling 1427)', async () => {
    const h = harness({ ...ON_TF_1_0_0, entrant_kind: 'team', team_default_size: 3 });

    await h.svc.updateTournament('t1', { format: TWO } as never, 'u1');

    expect(writesTo(h.db, 'tournaments')[0]?.row).toMatchObject({ format_json: TWO });
  });

  it('refuses double elimination on a team Tournament, and writes nothing', async () => {
    const h = harness({ ...ON_TF_1_0_0, entrant_kind: 'team', team_default_size: 3 });

    const error = await h.svc
      .updateTournament('t1', { format: { ...S3, ending: 'double_elim' } } as never, 'u1')
      .then(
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

  it('keeps the two-round format of a Tournament switched to team, clears a double elimination', async () => {
    const kept = harness(STORED);
    await kept.svc.updateTournament(
      't1',
      { entrantKind: 'team', teamDefaultSize: 3 } as never,
      'u1',
    );
    expect(writesTo(kept.db, 'tournaments')[0]?.row).toMatchObject({ entrant_kind: 'team' });
    expect(writesTo(kept.db, 'tournaments')[0]?.row).not.toHaveProperty('format_json');

    const cleared = harness({ ...STORED, format_json: { ...S3, ending: 'double_elim' } });
    await cleared.svc.updateTournament(
      't1',
      { entrantKind: 'team', teamDefaultSize: 3 } as never,
      'u1',
    );
    expect(writesTo(cleared.db, 'tournaments')[0]?.row).toMatchObject({
      entrant_kind: 'team',
      format_json: null,
    });
  });
});
