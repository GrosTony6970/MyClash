import { beforeEach, describe, expect, it, vi } from 'vitest';
import { failCall } from '../../common/testing/failing-call';
import { warningsOf } from '../../common/testing/quiet-failed-calls';
import { selectsFor, writesTo } from '../../common/testing/supabase-chain';
import { updateTournamentSchema } from './dto/events.dto';
import { harness, ON_TF_1_0_0, type Row } from './rules-write.fixtures';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/**
 * Which bouts can be presented, saved on the Tournament's page (ruling 1823). A change ends the
 * presentations of that Tournament: the TVs listen to the bouts, not to the Tournament, so a TV on a
 * healthy live link would keep the presentation on the screen until something else moved.
 */

const PHASES = [
  { id: 'ph-pools', tournament_id: 't1' },
  { id: 'ph-bracket', tournament_id: 't1' },
  { id: 'ph-other', tournament_id: 't2' },
];

function over(stored: string) {
  const row: Row = { ...ON_TF_1_0_0, presentation_from: stored };
  const opened = harness(row, {}, { phases: { rows: PHASES }, matches: { rows: [] } });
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
  it('clears the step of the Tournament’s waiting bouts, after the save', async () => {
    const { db, save } = over('finals');

    await save({ presentationFrom: 'off' });

    expect(db.writes.map(({ table }) => table)).toEqual(['tournaments', 'matches']);
    const [write] = writesTo(db, 'matches');
    expect(write).toMatchObject({ op: 'update', row: { presentation_step: null } });
    expect(write?.row).toEqual({ presentation_step: null });
    expect(write?.filters).toEqual([
      { method: 'in', args: ['phase_id', ['ph-pools', 'ph-bracket']] },
      { method: 'eq', args: ['status', 'scheduled'] },
      { method: 'not', args: ['presentation_step', 'is', null] },
    ]);
    expect(selectsFor(db.from, 'phases')).toContain('id');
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
    const { db, save } = over('finals');
    const failed = failCall(db.from, { table: 'matches', verb: 'update' });

    await expect(save({ presentationFrom: 'off' })).resolves.toBeDefined();

    expect(failed()).toBe(true);
    expect(warned()).toEqual([
      'The presentations of Tournament t1 were not ended: connection_failure (08006)',
    ]);
  });
});
