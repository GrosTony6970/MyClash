import { ConflictException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { PresentationStepService } from './presentation-step.service';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/**
 * The press of the table referee (rulings 1822, 1828). Which bout, which step and what is refused is
 * here; the database function decides whether the bout still waits (`pnpm db:presentation-probe`).
 */

type Row = Record<string, unknown>;

const FINAL: Row = {
  id: 'm-1',
  red_registration_id: 'reg-anna',
  blue_registration_id: 'reg-chloe',
  red_team_id: null,
  blue_team_id: null,
  locked_at: null,
  phases: {
    type: 'single_elim',
    config_json: { bracketSize: 8 },
    tournaments: { presentation_from: 'finals' },
  },
  bracket_slots: { round: 3, position: 1 },
};
const SEMI: Row = { bracket_slots: { round: 2, position: 1 } };
const OFF: Row = {
  phases: { ...(FINAL['phases'] as Row), tournaments: { presentation_from: 'off' } },
};

function over(row: Row = {}, answer: { data: unknown; error: unknown } = ok(true)) {
  const db = mockSupabase(
    { matches: { rows: [{ ...FINAL, ...row }] } },
    { set_presentation_step: () => answer as never },
  );
  return { db, service: new PresentationStepService(db as never) };
}
const ok = (data: boolean) => ({ data, error: null });

/** The refusal's status and code. */
const refusalOf = async (press: Promise<unknown>) => {
  const thrown = await press.then(
    () => null,
    (error: unknown) => error,
  );
  expect(thrown).toBeInstanceOf(ConflictException);
  return ((thrown as ConflictException).getResponse() as { code: string }).code;
};

beforeEach(() => {
  vi.restoreAllMocks();
});

describe('the press', () => {
  it.each([1, 2, 3, 4] as const)('asks the database for the step it names: %i', async (step) => {
    const { db, service } = over();

    await expect(service.press('m-1', step)).resolves.toEqual({ presentationStep: step });

    expect(db.rpc.mock.calls).toEqual([
      ['set_presentation_step', { p_match: 'm-1', p_step: step }],
    ]);
  });

  it('reads the bout it was sent for, with each column that decides', async () => {
    const { db, service } = over();

    await service.press('m-1', 1);

    expect(filtersFor(db.from, 'matches', 'eq')).toEqual([['id', 'm-1']]);
    expect(selectsFor(db.from, 'matches')).toEqual([
      'locked_at,red_registration_id,blue_registration_id,red_team_id,blue_team_id,' +
        'phases!inner(type,config_json,tournaments!inner(presentation_from,events!inner(status))),' +
        'bracket_slots(round,position)',
    ]);
  });

  it('a bout that started, or is locked, is the function’s false: 409 presentation_not_waiting', async () => {
    const { service } = over({}, ok(false));
    expect(await refusalOf(service.press('m-1', 2))).toBe('presentation_not_waiting');
  });

  it.each<[string, Row, string]>([
    ['a semi-final, when only finals are presented', SEMI, 'presentation_not_offered'],
    ['a Pool bout', { bracket_slots: null }, 'presentation_not_offered'],
    ['the setting turned off', OFF, 'presentation_not_offered'],
    ['blue not known yet', { blue_registration_id: null }, 'presentation_side_missing'],
    ['red not known yet', { red_registration_id: null }, 'presentation_side_missing'],
    // The empty side is said first: the referee waits for a Fighter, not for the organiser.
    ['both reasons', { ...OFF, blue_registration_id: null }, 'presentation_side_missing'],
  ])('%s is refused, and nothing is written', async (_name, row, code) => {
    const { db, service } = over(row);

    expect(await refusalOf(service.press('m-1', 1))).toBe(code);

    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('a final of two teams is presented', async () => {
    const teams = { red_team_id: 'team-lyon', blue_team_id: 'team-dijon' };
    const { service } = over({ red_registration_id: null, blue_registration_id: null, ...teams });
    await expect(service.press('m-1', 1)).resolves.toEqual({ presentationStep: 1 });
  });

  it('a bout deleted since the door is not found', async () => {
    const { db, service } = over();
    await expect(service.press('m-gone', 1)).rejects.toBeInstanceOf(NotFoundException);
    expect(db.rpc).not.toHaveBeenCalled();
  });
});

describe('"Stop"', () => {
  it.each<[string, Row]>([
    ['the setting turned off', OFF],
    ['a side that left', { red_registration_id: null }],
    ['the final', {}],
  ])('is taken, whatever the bout is now: %s', async (_name, row) => {
    const { db, service } = over(row);

    await expect(service.press('m-1', null)).resolves.toEqual({ presentationStep: null });

    expect(db.rpc.mock.calls).toEqual([
      ['set_presentation_step', { p_match: 'm-1', p_step: null }],
    ]);
    // Nothing to judge, so nothing is read.
    expect(db.from).not.toHaveBeenCalled();
  });

  it('on a bout that started is refused like the other presses', async () => {
    const { service } = over({}, ok(false));
    expect(await refusalOf(service.press('m-1', null))).toBe('presentation_not_waiting');
  });
});

describe('a database that fails', () => {
  it.each([1, null] as const)('is a fault, never a refusal of the press (%j)', async (step) => {
    quietFailedCalls();
    const { service } = over({}, { data: null, error: { message: 'connection lost' } });

    const thrown = await service.press('m-1', step).catch((error: unknown) => error);

    expect(thrown).toBeInstanceOf(Error);
    expect(thrown).not.toBeInstanceOf(ConflictException);
    expect((thrown as Error).message).not.toContain('connection lost');
  });
});
