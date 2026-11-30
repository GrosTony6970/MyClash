import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CLUB_START_FORFEIT_RULES } from '@myclash/types/forfeit-rules';
import { OwnWordsError } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';
import {
  mockSupabase,
  selectsFor,
  supabaseChain,
  writesTo,
  type RecordedWrite,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { fighterStatusDouble } from './fighter-status.fixtures';
import { MatchForfeitsService } from './match-forfeits.service';
import { teamBout } from './match-forfeits.team.fixtures';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/**
 * The shape of ruling 1205, for every step of the forfeit door after its record and its completed
 * bout are saved: a failure is reported once (door `matches/forfeit`), the forfeit stands and the
 * door answers. Thrown, it answered 500 over a saved forfeit, and the panel's second press met
 * "Match is already closed". The completion of the bout itself still throws: a bout in play under
 * its record is no success. So does the status settle (ruling 1212, `match-forfeits.settle.test.ts`).
 */

const FETCH_FAILED = { code: '', message: 'TypeError: fetch failed' };
const DOOR = { door: 'matches/forfeit' };
const FORFEITS = { forfeitingRegistrationId: 'reg-paul', reason: 'voluntary' } as const;

const bout = (type: string, status: string) => ({
  id: 'match-1',
  phase_id: 'phase-1',
  bracket_slot_id: type === 'pool' ? null : 'slot-1',
  red_registration_id: 'reg-paul',
  blue_registration_id: 'reg-marc',
  red_score: 0,
  blue_score: 0,
  status,
  phases: { id: 'phase-1', type, tournament_id: 'tournament-1', config_json: {} },
});

const TABLES: Record<string, TableSeed> = {
  match_forfeits: { rows: [], returning: { id: 'forfeit-1' } },
  bracket_slots: {
    rows: [
      {
        id: 'slot-1',
        phase_id: 'phase-1',
        round: 1,
        source_a_type: 'seed',
        source_b_type: 'seed',
        registration_a_id: 'reg-paul',
        registration_b_id: 'reg-marc',
      },
    ],
  },
  registrations: {
    rows: [{ id: 'reg-zoe', tournament_id: 'tournament-1', status: 'checked_in', seed: 3 }],
  },
  tournaments: {
    rows: [{ id: 'tournament-1', event_id: 'event-1', penalty_ruleset_id: 'pr-1' }],
  },
  penalty_rulesets: {
    rows: [
      {
        id: 'pr-1',
        first_black_card_forfeit: 'match',
        second_black_card_forfeit: 'tournament',
        forfeit_rules: CLUB_START_FORFEIT_RULES,
      },
    ],
  },
};

function door(type: string, status = 'running') {
  const db = mockSupabase({ ...TABLES, matches: { rows: [bout(type, status)] } });
  const completion = { onMatchCompleted: vi.fn(async () => {}) };
  const settles = fighterStatusDouble();
  const service = new MatchForfeitsService(
    db as never,
    completion as never,
    undefined,
    { findDownstreamMatchIds: async () => ['sf-1'], clearDownstreamOf: async () => {} } as never,
    undefined,
    undefined,
    settles,
  );
  return {
    db,
    completion,
    status: settles,
    forfeit: () => service.createForfeit('match-1', FORFEITS),
  };
}

type Db = ReturnType<typeof mockSupabase>;
type Row = Record<string, unknown>;

/** The writes of `table` whose row `fails` picks meet a blip, each time. */
function blipOnWrite(db: Db, table: string, fails: (row: Row) => boolean) {
  const seeded = db.from.getMockImplementation()!;
  db.from.mockImplementation((name: string) => {
    const chain = seeded(name);
    if (name !== table) return chain;
    const update = chain.update;
    chain.update = vi.fn((row: Row) =>
      fails(row) ? supabaseChain({ data: null, error: FETCH_FAILED }) : update(row as never),
    ) as never;
    return chain;
  });
}

const reports = () => vi.mocked(captureApiException).mock.calls;
const blip = (what: string) => [new OwnWordsError(`${what}: no code`), DOOR];
const updates = (db: Db, table: string) =>
  writesTo(db, table)
    .filter((write) => write.op === 'update')
    .map((write) => write.row as Row);

beforeEach(() => {
  vi.mocked(captureApiException).mockClear();
  // The failures are driven on purpose: their lines are the door's and the Database logger's.
  vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});

describe('the forfeit door answers done when a step after its record fails', () => {
  it('the write of the bouts it feeds', async () => {
    const { db, status, forfeit } = door('single_elim');
    blipOnWrite(db, 'match_forfeits', (row) => 'downstream_match_ids' in row);

    await expect(forfeit()).resolves.toMatchObject({ id: 'forfeit-1' });

    expect(reports()).toEqual([blip('the write of match_forfeits')]);
    expect(status.calls).toHaveLength(1);
  });

  it('the stamp of its result: the settle still runs', async () => {
    const { db, status, forfeit } = door('pool');
    blipOnWrite(db, 'match_forfeits', (row) => 'resulting_match_state' in row);

    await expect(forfeit()).resolves.toMatchObject({ id: 'forfeit-1' });

    expect(reports()).toEqual([
      [
        expect.objectContaining({ message: expect.stringContaining('did not keep its result') }),
        DOOR,
      ],
    ]);
    expect(status.calls).toHaveLength(1);
  });

  it('the hand-on of a bracket bout: the stamp and the settle still run', async () => {
    const { db, completion, status, forfeit } = door('single_elim');
    const fault = new Error('bracket down');
    completion.onMatchCompleted.mockRejectedValueOnce(fault);

    await expect(forfeit()).resolves.toMatchObject({ id: 'forfeit-1' });

    expect(reports()).toEqual([[fault, DOOR]]);
    expect(updates(db, 'match_forfeits')).toContainEqual(
      expect.objectContaining({ resulting_match_state: expect.anything() }),
    );
    expect(status.calls).toHaveLength(1);
  });

  it('the hand-on of a team’s bout', async () => {
    const { completion, forfeit } = teamBout();
    const fault = new Error('completion down');
    completion.onMatchCompleted.mockRejectedValueOnce(fault);

    await expect(forfeit()).resolves.toMatchObject({ forfeiting_team_id: 'team-red' });

    expect(reports()).toEqual([[fault, DOOR]]);
  });
});

const COMPLETED = expect.objectContaining({
  status: 'completed',
  winner_registration_id: 'reg-marc',
});
const ZOE_ON_BOUT = expect.objectContaining({ red_registration_id: 'reg-zoe' });
const PAUL_ON_BOUT = expect.objectContaining({ red_registration_id: 'reg-paul' });
const slotNames = (db: Db) => updates(db, 'bracket_slots').map((row) => row['registration_a_id']);
/** Whether a recorded write would match `row`, by every `.eq` that scoped it. */
const wouldWrite = (write: RecordedWrite, row: Row) =>
  write.filters.every(({ args: [column, value] }) => row[column as string] === value);
const writeNaming = (db: Db, table: string, column: string, id: string) =>
  writesTo(db, table).find((write) => (write.row as Row)[column] === id)!;

describe('a no-show’s reserve, when a write after the record fails', () => {
  it('the reserve’s stamp on the record: the reserve keeps the place', async () => {
    const { db, forfeit } = door('single_elim', 'scheduled');
    blipOnWrite(db, 'match_forfeits', (row) => 'replacement_registration_id' in row);

    await expect(forfeit()).resolves.toMatchObject({ id: 'forfeit-1' });

    expect(reports()).toEqual([blip('the write of match_forfeits')]);
    expect(updates(db, 'matches')).toEqual([ZOE_ON_BOUT]);
  });

  it('the bout’s write: it is put back, its slot is never touched, and it is forfeited', async () => {
    const { db, forfeit } = door('single_elim', 'scheduled');
    blipOnWrite(db, 'matches', (row) => row['red_registration_id'] === 'reg-zoe');

    await expect(forfeit()).resolves.toMatchObject({ id: 'forfeit-1' });

    expect(reports()).toEqual([blip('the write of matches')]);
    expect(slotNames(db)).toEqual([]);
    expect(updates(db, 'matches')).toEqual([PAUL_ON_BOUT, COMPLETED]);
  });

  it('the slot’s write: both are put back, so both name Paul, and the bout is forfeited', async () => {
    const { db, forfeit } = door('single_elim', 'scheduled');
    blipOnWrite(db, 'bracket_slots', (row) => row['registration_a_id'] === 'reg-zoe');

    await expect(forfeit()).resolves.toMatchObject({ id: 'forfeit-1' });

    expect(reports()).toEqual([blip('the write of bracket_slots')]);
    expect(slotNames(db)).toEqual(['reg-paul']);
    expect(updates(db, 'matches')).toEqual([ZOE_ON_BOUT, PAUL_ON_BOUT, COMPLETED]);
  });

  it('a put-back of the slot that fails too still puts the bout back', async () => {
    const { db, forfeit } = door('single_elim', 'scheduled');
    blipOnWrite(db, 'bracket_slots', () => true);

    await expect(forfeit()).resolves.toMatchObject({ id: 'forfeit-1' });

    expect(updates(db, 'matches')).toEqual([ZOE_ON_BOUT, PAUL_ON_BOUT, COMPLETED]);
    expect(reports()).toEqual([
      blip('the write of bracket_slots'),
      blip('the write of bracket_slots'),
    ]);
  });

  it('a put-back of the bout that fails too still put the slot back', async () => {
    const { db, forfeit } = door('single_elim', 'scheduled');
    blipOnWrite(db, 'bracket_slots', (row) => row['registration_a_id'] === 'reg-zoe');
    blipOnWrite(db, 'matches', (row) => row['red_registration_id'] === 'reg-paul');

    await expect(forfeit()).resolves.toMatchObject({ id: 'forfeit-1' });

    expect(slotNames(db)).toEqual(['reg-paul']);
    expect(reports()).toEqual([blip('the write of bracket_slots'), blip('the write of matches')]);
  });

  it('a put-back of the bout undoes this reserve’s seat only', async () => {
    const { db, forfeit } = door('single_elim', 'scheduled');
    blipOnWrite(db, 'matches', (row) => row['red_registration_id'] === 'reg-zoe');

    await forfeit();

    const putBack = writeNaming(db, 'matches', 'red_registration_id', 'reg-paul');
    const bout = { id: 'match-1', status: 'scheduled', red_registration_id: 'reg-zoe' };
    expect(wouldWrite(putBack, bout)).toBe(true);
    // Another reserve seated since, another bout, or a bout that started: it writes nothing.
    expect(wouldWrite(putBack, { ...bout, red_registration_id: 'reg-luc' })).toBe(false);
    expect(wouldWrite(putBack, { ...bout, id: 'match-2' })).toBe(false);
    expect(wouldWrite(putBack, { ...bout, status: 'running' })).toBe(false);
  });

  it('a put-back of the slot undoes this reserve’s seat only', async () => {
    const { db, forfeit } = door('single_elim', 'scheduled');
    blipOnWrite(db, 'bracket_slots', (row) => row['registration_a_id'] === 'reg-zoe');

    await forfeit();

    const putBack = writeNaming(db, 'bracket_slots', 'registration_a_id', 'reg-paul');
    const slot = { id: 'slot-1', registration_a_id: 'reg-zoe' };
    expect(wouldWrite(putBack, slot)).toBe(true);
    expect(wouldWrite(putBack, { ...slot, registration_a_id: 'reg-luc' })).toBe(false);
    expect(wouldWrite(putBack, { ...slot, id: 'slot-2' })).toBe(false);
  });
});

describe('a no-show’s reserve takes the place only of a bout that waits to be fought', () => {
  const NONE = { data: [], error: null };

  /** The write of the reserve on `table` matches no row; a read of the bout then answers `read`. */
  function unmatched(db: Db, table: string, column: string, read?: unknown) {
    const seeded = db.from.getMockImplementation()!;
    db.from.mockImplementation((name: string) => {
      const chain = seeded(name);
      const { update, select } = chain;
      if (name === table) {
        chain.update = vi.fn((row: Row) => {
          const write = update(row as never);
          return row[column] === 'reg-zoe' ? supabaseChain(NONE) : write;
        }) as never;
      }
      if (name === 'matches') {
        chain.select = vi.fn((columns: string) =>
          columns === 'status' ? supabaseChain(read as never) : select(columns),
        ) as never;
      }
      return chain;
    });
  }

  it('a bout still waiting: the reserve is on the bout then on its slot, and it is not completed', async () => {
    const { db, forfeit } = door('single_elim', 'scheduled');

    await expect(forfeit()).resolves.toMatchObject({ id: 'forfeit-1' });

    const seats = db.writes.filter(({ table }) => ['matches', 'bracket_slots'].includes(table));
    expect(seats.map(({ table }) => table)).toEqual(['matches', 'bracket_slots']);
    expect(slotNames(db)).toEqual(['reg-zoe']);
    expect(updates(db, 'matches')).toEqual([ZOE_ON_BOUT]);
    const onBout = writeNaming(db, 'matches', 'red_registration_id', 'reg-zoe');
    const bout = { id: 'match-1', status: 'scheduled', red_registration_id: 'reg-paul' };
    expect(wouldWrite(onBout, bout)).toBe(true);
    expect(wouldWrite(onBout, { ...bout, status: 'completed' })).toBe(false);
    expect(wouldWrite(onBout, { ...bout, red_registration_id: 'reg-luc' })).toBe(false);
    const onSlot = writeNaming(db, 'bracket_slots', 'registration_a_id', 'reg-zoe');
    expect(wouldWrite(onSlot, { id: 'slot-1', registration_a_id: 'reg-paul' })).toBe(true);
    expect(wouldWrite(onSlot, { id: 'slot-1', registration_a_id: 'reg-luc' })).toBe(false);
    expect(selectsFor(db.from, 'matches')).toContain('id');
    expect(selectsFor(db.from, 'bracket_slots')).toContain('id');
    expect(reports()).toEqual([]);
  });

  it('a second send completed it: nobody is seated, its slot is never touched', async () => {
    const warned = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { db, forfeit } = door('single_elim', 'scheduled');
    unmatched(db, 'matches', 'red_registration_id', { data: { status: 'completed' }, error: null });

    await expect(forfeit()).resolves.toMatchObject({ id: 'forfeit-1' });

    expect(slotNames(db)).toEqual([]);
    // Asked on the bout once, and not put back on it: its names are as they were.
    expect(updates(db, 'matches')).toEqual([ZOE_ON_BOUT, COMPLETED]);
    expect(updates(db, 'match_forfeits')).not.toContainEqual(
      expect.objectContaining({ replacement_registration_id: 'reg-zoe' }),
    );
    expect(warned).toHaveBeenCalledWith(
      'No reserve was seated on bout match-1: it no longer waits to be fought',
    );
    expect(reports()).toEqual([]);
    warned.mockRestore();
  });

  it.each([
    ['still waits (its side was renamed)', { data: { status: 'scheduled' }, error: null }],
    ['is gone', { data: null, error: null }],
    ['cannot be read', { data: null, error: FETCH_FAILED }],
  ])('no row matched and the bout %s: reported as a failed write', async (_, read) => {
    const warned = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { db, forfeit } = door('single_elim', 'scheduled');
    unmatched(db, 'matches', 'red_registration_id', read);

    await expect(forfeit()).resolves.toMatchObject({ id: 'forfeit-1' });

    expect(reports()).toEqual([blip('the write of matches')]);
    expect(slotNames(db)).toEqual([]);
    expect(warned).not.toHaveBeenCalled();
    warned.mockRestore();
  });

  it('its slot names another Fighter: the slot is left alone, the bout put back, and it is reported', async () => {
    const { db, forfeit } = door('single_elim', 'scheduled');
    unmatched(db, 'bracket_slots', 'registration_a_id');

    await expect(forfeit()).resolves.toMatchObject({ id: 'forfeit-1' });

    expect(slotNames(db)).toEqual(['reg-zoe']);
    expect(updates(db, 'matches')).toEqual([ZOE_ON_BOUT, PAUL_ON_BOUT, COMPLETED]);
    expect(reports()).toEqual([blip('the write of bracket_slots')]);
  });
});

it('the completion of the bout still throws: a bout in play is no success to answer', async () => {
  const { db, forfeit } = door('pool');
  blipOnWrite(db, 'matches', (row) => row['status'] === 'completed');

  await expect(forfeit()).rejects.toThrow('was not completed by its forfeit');
  expect(reports()).toEqual([]);
});
