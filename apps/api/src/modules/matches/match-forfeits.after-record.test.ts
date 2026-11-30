import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CLUB_START_FORFEIT_RULES } from '@myclash/types/forfeit-rules';
import { OwnWordsError } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';
import {
  mockSupabase,
  supabaseChain,
  writesTo,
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
 * its record is no success.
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

  it('the status settle', async () => {
    const { db, status, forfeit } = door('pool');
    const fault = new Error('the database is away');
    status.settle.mockRejectedValueOnce(fault);

    await expect(forfeit()).resolves.toMatchObject({ id: 'forfeit-1' });

    expect(reports()).toEqual([[fault, DOOR]]);
    expect(updates(db, 'matches')).toEqual([expect.objectContaining({ status: 'completed' })]);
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

describe('a no-show’s reserve, when a write after the record fails', () => {
  const COMPLETED = expect.objectContaining({
    status: 'completed',
    winner_registration_id: 'reg-marc',
  });

  it('the reserve’s stamp on the record: the reserve keeps the place', async () => {
    const { db, forfeit } = door('single_elim', 'scheduled');
    blipOnWrite(db, 'match_forfeits', (row) => 'replacement_registration_id' in row);

    await expect(forfeit()).resolves.toMatchObject({ id: 'forfeit-1' });

    expect(reports()).toEqual([blip('the write of match_forfeits')]);
    expect(updates(db, 'matches')).toEqual([
      expect.objectContaining({ red_registration_id: 'reg-zoe' }),
    ]);
  });

  it('the slot’s write: it is put back, and the bout is forfeited with no reserve', async () => {
    const { db, forfeit } = door('single_elim', 'scheduled');
    blipOnWrite(db, 'bracket_slots', (row) => row['registration_a_id'] === 'reg-zoe');

    await expect(forfeit()).resolves.toMatchObject({ id: 'forfeit-1' });

    expect(reports()).toEqual([blip('the write of bracket_slots')]);
    expect(updates(db, 'bracket_slots')).toEqual([
      expect.objectContaining({ registration_a_id: 'reg-paul' }),
    ]);
    expect(updates(db, 'matches')).toEqual([
      expect.objectContaining({ red_registration_id: 'reg-paul' }),
      COMPLETED,
    ]);
  });

  it('the bout’s write: the slot is put back, so both name Paul, and the bout is forfeited', async () => {
    const { db, forfeit } = door('single_elim', 'scheduled');
    blipOnWrite(db, 'matches', (row) => row['red_registration_id'] === 'reg-zoe');

    await expect(forfeit()).resolves.toMatchObject({ id: 'forfeit-1' });

    expect(reports()).toEqual([blip('the write of matches')]);
    expect(updates(db, 'bracket_slots').map((row) => row['registration_a_id'])).toEqual([
      'reg-zoe',
      'reg-paul',
    ]);
    expect(updates(db, 'matches')).toEqual([
      expect.objectContaining({ red_registration_id: 'reg-paul' }),
      COMPLETED,
    ]);
  });
});

it('the completion of the bout still throws: a bout in play is no success to answer', async () => {
  const { db, forfeit } = door('pool');
  blipOnWrite(db, 'matches', (row) => row['status'] === 'completed');

  await expect(forfeit()).rejects.toThrow('was not completed by its forfeit');
  expect(reports()).toEqual([]);
});
