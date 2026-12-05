import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FrozenResultsGuard } from '../matches/frozen-results.guard';
import { buildMigrationSchema } from '../../common/testing/migration-schema';
import { lastFunctionParams } from '../../common/testing/migration-function';
import { warningsOf } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  queriedTables,
  selectsFor,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import * as beforeReset from '../matches/hit-before-reset';
import {
  ANNA,
  BEN,
  FIRST,
  LINEUP_SELECT,
  LYON,
  MARC,
  NOW,
  PARIS,
  PLACED,
  REMOVED,
  TAP,
  WIRE,
  setup,
  stored,
} from './lineups.fixtures';

/**
 * A pad records who is on for a team of a Match (the 2a plan, call 14). The real service over the
 * real over-Event guard, the reset check and the stamp check; `record_match_lineup` is a double of
 * what 0296 does. Lyon is red (Anna, Ben), Paris is blue (Marc).
 */

const ARGUMENTS = {
  p_client_uuid: TAP,
  p_match_id: 'm1',
  p_team_id: LYON,
  p_turn: 1,
  p_position: 1,
  p_team_slot_id: ANNA,
  p_occurred_at: PLACED,
  p_by_user_id: null,
  p_staff_account_id: 'staff-1',
  p_rewrites: null,
  p_duel: null,
};
const NEW = { ...WIRE, id: 'lineup-new' };
const keyGone = (key: string) => ({
  data: null,
  error: {
    code: '23503',
    message: `insert or update on table "match_lineups" violates foreign key constraint "${key}"`,
  },
});

let warned: () => string[];

beforeEach(() => {
  warned = warningsOf('SlotStamps');
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a new tap', () => {
  it('is written by the one function, with its whole payload, and answered by name', async () => {
    const t = setup();

    await expect(t.send()).resolves.toEqual(NEW);

    expect(t.db.rpc.mock.calls).toEqual([['record_match_lineup', ARGUMENTS]]);
    expect(t.db.writes).toEqual([]);
    expect(warned()).toEqual([]);
  });

  it('names every parameter of the function, and no other', async () => {
    const t = setup();

    await t.send();

    const sent = Object.keys(t.calls()[0]!).sort();
    expect(sent).toEqual(lastFunctionParams('record_match_lineup').sort());
  });

  it('reads the replay, the bout and the answer, each by its own key', async () => {
    const t = setup();

    await t.send();

    expect(selectsFor(t.db.from, 'match_lineups')).toEqual([LINEUP_SELECT, LINEUP_SELECT]);
    expect(filtersFor(t.db.from, 'match_lineups', 'eq')).toEqual([
      ['client_uuid', TAP],
      ['id', 'lineup-new'],
    ]);
    // The over-Event guard's read, then the door's own.
    expect(selectsFor(t.db.from, 'matches')).toEqual([
      'id, phase_id',
      'id, locked_at, red_team_id, blue_team_id',
    ]);
    expect(filtersFor(t.db.from, 'matches', 'eq')).toEqual([
      ['id', 'm1'],
      ['id', 'm1'],
    ]);
    expect(selectsFor(t.db.from, 'team_slots')).toEqual(['id, team_id']);
  });

  it('reads columns that a migration makes', () => {
    const columns = LINEUP_SELECT.slice(0, LINEUP_SELECT.indexOf(', team_slots')).split(', ');
    const known = buildMigrationSchema().columns.get('match_lineups')!;
    expect(columns.filter((column) => !known.has(column))).toEqual([]);
    expect(columns).toHaveLength(10);
  });

  it('of an account keeps the account', async () => {
    const t = setup();

    await t.send({}, { userId: 'u-1', canOverrideLocked: false });

    expect(t.calls()[0]).toEqual({ ...ARGUMENTS, p_by_user_id: 'u-1', p_staff_account_id: null });
  });

  it.each(['scheduled', 'running', 'paused', 'completed'])(
    'is taken on a %s bout',
    async (status) => {
      const t = setup({ bout: { status } });

      await expect(t.send()).resolves.toEqual(NEW);
    },
  );

  it('of the blue team, with a number and nobody named', async () => {
    const t = setup();

    await expect(
      t.send({ teamId: PARIS, position: 3, teamSlotId: null, turn: 2 }),
    ).resolves.toEqual({
      ...NEW,
      teamId: PARIS,
      position: 3,
      teamSlotId: null,
      turn: 2,
      name: null,
    });
    expect(t.calls()[0]).toEqual({
      ...ARGUMENTS,
      p_team_id: PARIS,
      p_position: 3,
      p_team_slot_id: null,
      p_turn: 2,
    });
    expect(queriedTables(t.db.from)).not.toContain('team_slots');
  });

  it('of a member whose name was removed says so', async () => {
    const t = setup();

    await expect(t.send({ teamSlotId: REMOVED })).resolves.toEqual({
      ...NEW,
      teamSlotId: REMOVED,
      name: null,
      removed: true,
    });
  });
});

describe('when the tap was made', () => {
  it('is its age, off the server’s clock, whatever the tablet’s time of day', async () => {
    const t = setup();
    await t.send({ occurredAt: '2020-01-01T00:00:00Z', sentAt: '2020-01-01T02:00:00Z' });
    expect(t.calls()[0]!['p_occurred_at']).toBe('2026-12-01T08:00:00.000Z');
  });

  it('is now for a send dated before its tap', async () => {
    const t = setup();
    await t.send({ occurredAt: '2026-12-01T13:00:00Z', sentAt: '2026-12-01T12:00:00Z' });
    expect(t.calls()[0]!['p_occurred_at']).toBe(NOW);
  });

  it('a day old to the second is taken', async () => {
    const t = setup();
    await t.send({ occurredAt: '2026-12-01T13:00:00Z', sentAt: '2026-12-02T13:00:00Z' });
    expect(t.calls()[0]!['p_occurred_at']).toBe('2026-11-30T10:00:00.000Z');
  });

  it('is not moved by the door’s own reads, however slow', async () => {
    const t = setup();
    const ask = FrozenResultsGuard.prototype.assertExchangeCreationAllowed;
    const slow = vi
      .spyOn(FrozenResultsGuard.prototype, 'assertExchangeCreationAllowed')
      .mockImplementation(async function (this: FrozenResultsGuard, ...args) {
        vi.setSystemTime(new Date('2026-12-01T10:00:07.000Z'));
        await ask.apply(this, args);
      });

    await t.send();

    expect(slow).toHaveBeenCalledTimes(1);
    expect(t.calls()[0]!['p_occurred_at']).toBe(PLACED);
  });

  it('of the replay’s read too', async () => {
    const t = setup();
    const ask = t.db.from.getMockImplementation()!;
    t.db.from.mockImplementationOnce((table) => {
      vi.setSystemTime(new Date('2026-12-01T10:00:07.000Z'));
      return ask(table);
    });

    await t.send();

    expect(t.calls()[0]!['p_occurred_at']).toBe(PLACED);
  });

  it('is asked of the last reset by its placed time, through the one owner', async () => {
    const asked = vi.spyOn(beforeReset, 'assertScoredAfterLastReset');
    const t = setup({ resetAt: '2026-12-01T09:59:54.000Z' });

    await t.send();

    expect(asked.mock.calls).toEqual([[t.db.service, 'm1', PLACED]]);
    expect(t.calls()).toHaveLength(1);
  });
});

/**
 * The official picks Anna at 0.0 s and the wifi delivers it at 4.0 s; at 3.0 s they correct to Ben,
 * same turn (ruling 1187), and Ben's quick request is placed at 3.1 s.
 */
describe('a tap that corrects an earlier one of the same pad', () => {
  const anna = () => stored({ client_uuid: FIRST, occurred_at: '2026-12-01T09:59:59+00:00' });
  const ben = { teamSlotId: BEN, position: 2 };
  const BEN_ON = { ...WIRE, teamSlotId: BEN, position: 2, name: 'Ben B' };

  it('names it, and takes its turn though its own request was the quicker one', async () => {
    const t = setup({ rows: [anna()] });

    await expect(t.send({ ...ben, rewrites: FIRST })).resolves.toEqual({
      ...BEN_ON,
      // The turn's time does not go back.
      occurredAt: '2026-12-01T09:59:59.000Z',
    });

    expect(t.calls()).toEqual([
      { ...ARGUMENTS, p_position: 2, p_team_slot_id: BEN, p_rewrites: FIRST },
    ]);
  });

  it('that names no tap is judged by the times alone', async () => {
    const t = setup({ rows: [anna()] });

    await expect(t.send(ben)).resolves.toMatchObject({ name: 'Anna A' });

    expect(t.calls()[0]).toMatchObject({ p_rewrites: null });
  });

  it('whose first tap another tablet overwrote is judged by the times alone', async () => {
    const t = setup({ rows: [{ ...anna(), client_uuid: 'another tap' }] });

    await expect(t.send({ ...ben, rewrites: FIRST })).resolves.toMatchObject({ name: 'Anna A' });
  });

  it('keeps naming it in the second call, when the member’s row is gone', async () => {
    const t = setup({ answers: [keyGone('match_lineups_team_slot_id_fkey')] });

    await t.send({ rewrites: FIRST });

    expect(t.calls()).toEqual([
      { ...ARGUMENTS, p_rewrites: FIRST },
      { ...ARGUMENTS, p_rewrites: FIRST, p_team_slot_id: null },
    ]);
  });
});

describe('the member’s row (ruling 1183)', () => {
  it.each([
    ['of the other team', MARC],
    ['nobody knows', 'e0000000-0000-4000-8000-0000000000ff'],
  ])('%s is cleared and logged, and the number stays', async (_, teamSlotId) => {
    const t = setup();

    await expect(t.send({ teamSlotId })).resolves.toEqual({
      ...NEW,
      teamSlotId: null,
      name: null,
    });
    expect(t.calls()[0]).toEqual({ ...ARGUMENTS, p_team_slot_id: null });
    expect(warned()).toEqual([
      `Match m1: the red stamp is not kept as sent (row ${teamSlotId}, number 1): not a row of team ${LYON}`,
    ]);
  });

  it('of the blue team is judged against the blue team', async () => {
    const t = setup();

    await t.send({ teamId: PARIS, teamSlotId: MARC });

    expect(t.calls()[0]).toMatchObject({ p_team_id: PARIS, p_team_slot_id: MARC });
    expect(warned()).toEqual([]);
  });

  it('deleted between the check and the write: once more with no row, logged', async () => {
    const t = setup({ answers: [keyGone('match_lineups_team_slot_id_fkey')] });

    await expect(t.send()).resolves.toEqual({ ...NEW, teamSlotId: null, name: null });

    expect(t.calls()).toEqual([ARGUMENTS, { ...ARGUMENTS, p_team_slot_id: null }]);
    expect(warned()).toEqual([
      'Match m1: the row of a stamp was deleted (match_lineups_team_slot_id_fkey): ' +
        JSON.stringify({ team_slot_id: ANNA }),
    ]);
  });
});

describe('a tap sent again', () => {
  it('is the saved row, read once, before anything else is asked', async () => {
    const t = setup({ rows: [stored()] });

    await expect(t.send()).resolves.toEqual(WIRE);

    expect(queriedTables(t.db.from)).toEqual(['match_lineups']);
    expect(filtersFor(t.db.from, 'match_lineups', 'eq')).toEqual([['client_uuid', TAP]]);
    expect(t.calls()).toEqual([]);
  });

  it.each<[string, Parameters<typeof setup>[0]]>([
    ['the Event is over', { eventStatus: 'completed' }],
    ['the bout is locked', { bout: { locked_at: NOW } }],
    ['the team left the bout', { bout: { red_team_id: null } }],
    ['the bout was reset since', { resetAt: '2026-12-01T09:59:59.000Z' }],
  ])('is the saved row also when %s', async (_, s) => {
    const t = setup({ ...s, rows: [stored()] });

    await expect(t.send()).resolves.toEqual(WIRE);
    expect(t.calls()).toEqual([]);
  });

  it('is the saved row also when it is too old, or voided', async () => {
    const t = setup({ rows: [stored({ voided: true, voided_reason: 'reset' })] });

    await expect(t.send({ sentAt: '2026-12-09T13:00:00Z' })).resolves.toEqual({
      ...WIRE,
      voided: true,
    });
  });

  // Call 2: the overwrite wrote its own id, so the replay finds no row by its own.
  it('after a later tap took its turn: the stored row of the turn, and nothing is written', async () => {
    const ben = stored({ client_uuid: 'another tap', team_slot_id: BEN, position: 2 });
    ben['occurred_at'] = '2026-12-01T09:59:58+00:00';
    const t = setup({ rows: [ben] });
    const before = structuredClone(t.rows);

    await expect(t.send()).resolves.toEqual({
      ...WIRE,
      teamSlotId: BEN,
      position: 2,
      name: 'Ben B',
      occurredAt: '2026-12-01T09:59:58.000Z',
    });
    expect(t.rows).toEqual(before);
  });

  it('after an earlier tap of its turn: the later tap wins, on the same row', async () => {
    const ben = stored({ client_uuid: 'another tap', team_slot_id: BEN, position: 2 });
    ben['occurred_at'] = '2026-12-01T09:59:50+00:00';
    const t = setup({ rows: [ben] });

    await expect(t.send()).resolves.toEqual(WIRE);
    expect(t.rows).toHaveLength(1);
  });
});

describe('the times of both doors', () => {
  it('are one ISO form for one row: milliseconds and Z', async () => {
    const row: SupabaseRow = stored({
      occurred_at: '2026-12-01T10:59:55.9+01:00',
      recorded_at: '2026-12-01T10:00:00.123456+00:00',
    });
    const t = setup({ rows: [row] });

    const posted = await t.send();
    const [listed] = await t.service.listMatchLineups('m1');

    expect(posted).toEqual(listed);
    expect([posted.occurredAt, posted.recordedAt]).toEqual([
      '2026-12-01T09:59:55.900Z',
      '2026-12-01T10:00:00.123Z',
    ]);
  });
});
