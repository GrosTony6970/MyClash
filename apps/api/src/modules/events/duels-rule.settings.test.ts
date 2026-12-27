/**
 * The series of duels through a settings save (slice 6 plan, call 20; `settingsOfSave`). The
 * merged format is judged for every kind: a team Tournament is refused duels beside a swap rule or
 * best-of above 1, an individual one is refused the key itself. The swap rule stays judged for a
 * team Tournament only: an individual Tournament that stores a rule its format refuses, and no
 * duels, still saves (the anti-goal).
 */
import { HttpException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { settingsOfSave } from './ruleset-move-config';
import type { EntrantKind } from './tournament-kind';

/** Four duels in the Pools (an even count), three in the bracket and the finals. */
const DUELS = {
  pool: { count: 4, fightAll: true },
  bracket: { count: 3, fightAll: false },
  finals: { count: 3, fightAll: false },
};
const SECONDS = { count: 'seconds', every: 30, who: 'together' };
/** Survivor (rulings 1231, 1286): refused beside best-of above 1. */
const SURVIVOR = { count: 'points', every: 5, who: 'own' };

/** A TF_v1 Tournament of `entrant` storing `stored`'s match format, saved with `sent` on top. */
const save = (entrant: EntrantKind, sent: Record<string, unknown>, stored = { pointCap: 7 }) =>
  settingsOfSave({
    code: 'TF_v1',
    stored: { matchFormat: stored },
    patch: { matchFormat: sent },
    entrant,
  });

/** The refusal `run` throws: its status and its body. */
function refusalOf(run: () => unknown): { status: number; body: unknown } {
  try {
    run();
  } catch (error) {
    if (!(error instanceof HttpException)) throw error;
    return { status: error.getStatus(), body: error.getResponse() };
  }
  throw new Error('the save was not refused');
}

describe('a save of a series of duels', () => {
  it('stores the key on a team Tournament', () => {
    const format = save('team', { teamDuels: DUELS })['matchFormat'];
    expect(format).toMatchObject({ pointCap: 7, teamDuels: DUELS });
  });

  it('refuses a swap rule beside duels on a team Tournament (`swap_with_duels`)', () => {
    const { status, body } = refusalOf(() => save('team', { teamDuels: DUELS, teamSwap: SECONDS }));
    expect(status).toBe(400);
    expect(body).toMatchObject({ code: 'swap_with_duels' });
  });

  it('refuses survivor on venues beside duels with the duels code, never survivor’s own', () => {
    const sent = { teamDuels: DUELS, teamSwap: SURVIVOR, scoringUnit: 'venues' };
    const { body } = refusalOf(() => save('team', sent));
    expect(body).toMatchObject({ code: 'swap_with_duels' });
  });

  it.each([
    [
      'a step after a draw',
      { pool: [{ kind: 'draw' }, { kind: 'sudden_death' }] },
      'level_step_never_played',
    ],
    ['a draw in the bracket', { bracket: [{ kind: 'draw' }] }, 'level_bracket_draw'],
    ['a draw in the finals', { finals: [{ kind: 'draw' }] }, 'level_bracket_draw'],
  ])('refuses %s, on a Tournament of either kind', (_what, levelAtTime, code) => {
    for (const entrant of ['individual', 'team'] as const) {
      const { status, body } = refusalOf(() => save(entrant, { levelAtTime }));
      expect(status).toBe(400);
      expect(body).toMatchObject({ code });
    }
  });

  // Ruling 1241: the extra duel is played as a single bracket bout is, to extra time and sudden death.
  it('refuses a draw in the bracket of a series of duels too: its extra duel could end level', () => {
    const sent = { teamDuels: DUELS, levelAtTime: { bracket: [{ kind: 'draw' }] } };
    expect(refusalOf(() => save('team', sent)).body).toMatchObject({ code: 'level_bracket_draw' });
  });

  it('refuses best-of above 1 in a phase beside duels (`duels_with_best_of`)', () => {
    const { status, body } = refusalOf(() =>
      save('team', { teamDuels: DUELS, bestOf: { pool: 3 } }),
    );
    expect(status).toBe(400);
    expect(body).toMatchObject({ code: 'duels_with_best_of' });
  });

  it('refuses duels on an individual Tournament (`duels_on_individual`)', () => {
    const { status, body } = refusalOf(() => save('individual', { teamDuels: DUELS }));
    expect(status).toBe(400);
    expect(body).toMatchObject({ code: 'duels_on_individual' });
  });

  // The screens' PATCH (slice 6, B11b; correction 21): a change of one phase is sent alone.
  const STORED = { pointCap: 7, teamDuels: DUELS };
  /** The series a save writes. */
  const duelsOf = (sent: Record<string, unknown>, stored?: typeof STORED) =>
    (save('team', sent, stored)['matchFormat'] as { teamDuels?: unknown } | undefined)?.teamDuels;

  it('stores a whole series sent from none, each phase as sent', () => {
    expect(duelsOf({ teamDuels: DUELS })).toEqual(DUELS);
  });

  it('merges a change of the bracket’s count alone onto the stored series', () => {
    expect(duelsOf({ teamDuels: { bracket: { count: 5 } } }, STORED)).toEqual({
      ...DUELS,
      bracket: { count: 5, fightAll: false },
    });
  });

  it('removes the series on null: the format holds no key', () => {
    const format = save('team', { teamDuels: null }, STORED)['matchFormat'];
    expect(format).toMatchObject({ pointCap: 7 });
    expect(format).not.toHaveProperty('teamDuels');
  });

  // A stale tab (B11b review, minor 3): it read a series another tab has since turned off, and
  // sends the one phase it changed. Not the engine's English: the stale read, which the screen words.
  it('refuses one phase alone onto no series as a stale read (409 `rules_changed_since_read`)', () => {
    const { status, body } = refusalOf(() =>
      save('team', { teamDuels: { bracket: { count: 5 } } }),
    );
    expect(status).toBe(409);
    expect(body).toMatchObject({ code: 'rules_changed_since_read' });
  });

  // An individual Tournament holds no series to have read (closing review, part 2 M2): one phase
  // sent to it is refused for its kind, never as a stale read.
  it('refuses one phase alone on an individual Tournament as `duels_on_individual` (400)', () => {
    const { status, body } = refusalOf(() =>
      save('individual', { teamDuels: { bracket: { count: 5 } } }),
    );
    expect(status).toBe(400);
    expect(body).toMatchObject({ code: 'duels_on_individual' });
  });

  it('refuses duels sent onto a stored best-of 3 (`duels_with_best_of`)', () => {
    const stored = { pointCap: 7, bestOf: { pool: 3, bracket: 1, finals: 1 } };
    const { status, body } = refusalOf(() => save('team', { teamDuels: DUELS }, stored));
    expect(status).toBe(400);
    expect(body).toMatchObject({ code: 'duels_with_best_of' });
  });
});

describe('the anti-goal: an individual Tournament is never asked about its swap rule', () => {
  it('saves a format change while it stores survivor with best-of 3 and no duels', () => {
    const stored = { pointCap: 7, teamSwap: SURVIVOR, bestOf: { pool: 3, bracket: 1, finals: 1 } };
    const format = save('individual', { pointCap: 9 }, stored)['matchFormat'];
    expect(format).toMatchObject({ pointCap: 9, teamSwap: SURVIVOR, bestOf: { pool: 3 } });
  });
});
