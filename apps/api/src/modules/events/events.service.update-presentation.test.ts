import { beforeEach, describe, expect, it, vi } from 'vitest';
import { failCall } from '../../common/testing/failing-call';
import { warningsOf } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  writesTo,
} from '../../common/testing/supabase-chain';
import { PRESENTABLE_SELECT } from '../presentation/presentable-bout';
import { updateTournamentSchema } from './dto/events.dto';
import { endPresentationsOfOverEvent } from './presentation-setting';
import { harness, ON_TF_1_0_0, type Row } from './rules-write.fixtures';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/**
 * Which bouts can be presented, saved on the Tournament's page (ruling 1823). A change ends the
 * presentations that the new choice leaves out, and no other: the TVs listen to the bouts, not to the
 * Tournament, so a TV on a healthy live link would keep the presentation on the screen until something
 * else moved.
 */

/** A bout of the bracket of 8, presented, as the read after the save finds it. */
const presented = (id: string, round: number, setting: string, position = 1): Row => ({
  id,
  status: 'scheduled',
  presentation_step: 2,
  locked_at: null,
  red_registration_id: 'reg-anna',
  blue_registration_id: 'reg-chloe',
  red_team_id: null,
  blue_team_id: null,
  phases: {
    type: 'single_elim',
    config_json: { bracketSize: 8 },
    tournaments: {
      id: 't1',
      event_id: 'e1',
      presentation_from: setting,
      events: { status: 'running' },
    },
  },
  bracket_slots: { round, position },
  // The double filters rows by the name of the column asked, as written.
  'phases.tournaments.id': 't1',
  'phases.tournaments.event_id': 'e1',
});
const [SEMI, FINAL] = [2, 3];

function over(stored: string, bouts: Row[] = []) {
  const row: Row = { ...ON_TF_1_0_0, presentation_from: stored };
  const opened = harness(row, {}, { matches: { rows: bouts } });
  const save = (patch: Row) => opened.svc.updateTournament('t1', patch as never, 'u1');
  return { ...opened, save };
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe('presentationFrom, on a save of a Tournament', () => {
  it('is written to its column', async () => {
    const { db, save } = over('finals');
    await save({ presentationFrom: 'semis' });
    expect(writesTo(db, 'tournaments')[0]?.row).toMatchObject({ presentation_from: 'semis' });
  });

  it('is not written by a save that does not name it', async () => {
    const { db, save } = over('semis');
    await save({ name: 'Sabre Open' });
    expect(writesTo(db, 'tournaments')[0]?.row).not.toHaveProperty('presentation_from');
    expect(writesTo(db, 'matches')).toEqual([]);
  });

  it('knows four values: any other is refused by the body’s schema, a 400', () => {
    for (const presentationFrom of ['off', 'finals', 'semis', 'quarters'])
      expect(updateTournamentSchema.safeParse({ presentationFrom }).success).toBe(true);
    for (const presentationFrom of ['pools', '', null, true])
      expect(updateTournamentSchema.safeParse({ presentationFrom }).success).toBe(false);
  });
});

describe('a change of the setting', () => {
  it('ends the presentations that it leaves out, after the save', async () => {
    const { db, save } = over('finals', [presented('final', FINAL, 'off')]);

    await save({ presentationFrom: 'off' });

    expect(db.writes.map(({ table }) => table)).toEqual(['tournaments', 'matches']);
    const [write] = writesTo(db, 'matches');
    expect(write?.op).toBe('update');
    expect(write?.row).toEqual({ presentation_step: null });
    expect(write?.filters).toEqual([{ method: 'in', args: ['id', ['final']] }]);
  });

  it('asks for the Tournament’s waiting bouts with a step, and for what says "presentable"', async () => {
    const { db, save } = over('finals');
    await save({ presentationFrom: 'off' });
    expect(selectsFor(db.from, 'matches')).toContain(`id,${PRESENTABLE_SELECT}`);
    expect(filtersFor(db.from, 'matches', 'eq')).toEqual(
      expect.arrayContaining([
        ['phases.tournaments.id', 't1'],
        ['status', 'scheduled'],
      ]),
    );
    expect(filtersFor(db.from, 'matches', 'not')).toContainEqual(['presentation_step', 'is', null]);
    expect(writesTo(db, 'matches')).toEqual([]);
  });

  // The hall is reading the final when the organiser lets the semi-finals be presented too.
  it('leaves on the screen a bout that the new choice holds', async () => {
    const wider = over('finals', [presented('final', FINAL, 'semis')]);
    await wider.save({ presentationFrom: 'semis' });
    expect(writesTo(wider.db, 'matches')).toEqual([]);

    const narrower = over('semis', [
      presented('final', FINAL, 'finals'),
      presented('semi', SEMI, 'finals', 2),
    ]);
    await narrower.save({ presentationFrom: 'finals' });
    const [write] = writesTo(narrower.db, 'matches');
    expect(write?.filters).toEqual([{ method: 'in', args: ['id', ['semi']] }]);
  });

  it('is what clears: the same setting saved again clears nothing', async () => {
    const { db, save } = over('semis');
    await save({ presentationFrom: 'semis', name: 'Sabre Open' });
    expect(writesTo(db, 'tournaments')).toHaveLength(1);
    expect(writesTo(db, 'matches')).toEqual([]);
  });

  it('clears nothing on a check that writes nothing', async () => {
    const { db, svc } = over('finals');
    await svc.updateTournament('t1', { presentationFrom: 'off' } as never, 'u1', {
      checkOnly: true,
    });
    expect(db.writes).toEqual([]);
  });

  // The setting is saved: the next read of each TV obeys it. An error here would say it is not.
  it('is saved when the steps cannot be cleared, and the log says so', async () => {
    const warned = warningsOf('EventsService');
    const { db, save } = over('finals', [presented('final', FINAL, 'off')]);
    const failed = failCall(db.from, { table: 'matches', verb: 'update' });

    await expect(save({ presentationFrom: 'off' })).resolves.toBeDefined();

    expect(failed()).toBe(true);
    expect(warned()).toEqual([
      'The presentations left out of Tournament t1 were not ended: connection_failure (08006)',
    ]);
  });
});

/** "Stop" is refused on an Event that is over, so its save ends what is on the screens. */
describe('an Event that is over', () => {
  const statusOf = async (next: string | undefined) => {
    const bout = presented('final', FINAL, 'finals');
    const phases = bout['phases'] as { tournaments: Row };
    phases.tournaments['events'] = { status: next };
    const db = mockSupabase({ matches: { rows: [bout] } });
    await endPresentationsOfOverEvent(db.service as never, 'e1', next, { warn: vi.fn() });
    return db;
  };

  it.each(['completed', 'archived'])('%s: ends its presentations', async (status) => {
    const db = await statusOf(status);
    expect(filtersFor(db.from, 'matches', 'eq')).toContainEqual([
      'phases.tournaments.event_id',
      'e1',
    ]);
    const [write] = writesTo(db, 'matches');
    expect(write?.row).toEqual({ presentation_step: null });
    expect(write?.filters).toEqual([{ method: 'in', args: ['id', ['final']] }]);
  });

  it.each(['draft', 'published', 'running', undefined])('%s: reads nothing', async (status) => {
    expect((await statusOf(status)).from).not.toHaveBeenCalled();
  });
});
