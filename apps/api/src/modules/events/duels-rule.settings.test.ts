/**
 * The series of duels through a settings save (slice 6 plan, call 20; `settingsOfSave`). The
 * merged format is judged for every kind: a team Tournament is refused duels beside a swap rule or
 * best-of above 1, an individual one is refused the key itself. The swap rule stays judged for a
 * team Tournament only: an individual Tournament that stores a rule its format refuses, and no
 * duels, still saves (the anti-goal).
 */
import { BadRequestException } from '@nestjs/common';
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

/** The 400 `run` throws: its status and its body. */
function refusalOf(run: () => unknown): { status: number; body: unknown } {
  try {
    run();
  } catch (error) {
    if (!(error instanceof BadRequestException)) throw error;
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
});

describe('the anti-goal: an individual Tournament is never asked about its swap rule', () => {
  it('saves a format change while it stores survivor with best-of 3 and no duels', () => {
    const stored = { pointCap: 7, teamSwap: SURVIVOR, bestOf: { pool: 3, bracket: 1, finals: 1 } };
    const format = save('individual', { pointCap: 9 }, stored)['matchFormat'];
    expect(format).toMatchObject({ pointCap: 9, teamSwap: SURVIVOR, bestOf: { pool: 3 } });
  });
});
