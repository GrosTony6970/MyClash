/**
 * The places a Tournament has left (`places-left.ts`), and the doors that ask it. The story: the
 * Longsword Open takes 4. One is registered, one checked in, one waits, one is out: two places are left.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { fighterStatusDouble } from '../matches/fighter-status.fixtures';
import { placesOf } from './places-left';
import { RegistrationsService } from './registrations.service';

const entry = (id: string, status: string, tournament_id = 't-1') => ({
  id,
  tournament_id,
  status,
});
const ENTRIES = [
  entry('r-1', 'registered'),
  entry('r-2', 'checked_in'),
  entry('r-3', 'waitlist'),
  entry('r-4', 'withdrawn'),
  entry('r-5', 'disqualified'),
  entry('r-6', 'registered', 't-2'),
];
const world = (max_participants: number | null) =>
  mockSupabase({
    tournaments: { rows: [{ id: 't-1', event_id: 'event-1', max_participants }] },
    persons: { rows: [{ id: 'anna', event_id: 'event-1', global_person_id: 'g-anna' }] },
    registrations: { rows: ENTRIES, returning: { id: 'r-new' } },
  });

afterEach(() => vi.restoreAllMocks());

describe('the places of a Tournament', () => {
  it('counts who is registered or checked in, of this Tournament alone', async () => {
    const { service, from } = world(4);
    expect(await placesOf(service as never, 't-1')).toEqual({
      registeredCount: 2,
      maxParticipants: 4,
      left: 2,
    });
    expect(selectsFor(from, 'tournaments')).toEqual(['max_participants']);
    expect(filtersFor(from, 'tournaments', 'eq')).toEqual([['id', 't-1']]);
    expect(selectsFor(from, 'registrations')).toEqual(['id']);
    expect(filtersFor(from, 'registrations', 'eq')).toEqual([['tournament_id', 't-1']]);
    expect(filtersFor(from, 'registrations', 'in')).toEqual([
      ['status', ['registered', 'checked_in']],
    ]);
  });

  it('are never fewer than none, for a Tournament seated above its cap', async () => {
    const { service } = world(1);
    expect(await placesOf(service as never, 't-1')).toMatchObject({ registeredCount: 2, left: 0 });
  });

  it('are null with no cap, and nobody is counted', async () => {
    const { service, from } = world(null);
    expect(await placesOf(service as never, 't-1')).toBeNull();
    expect(selectsFor(from, 'registrations')).toEqual([]);
  });

  it.each(['tournaments', 'registrations'])('that cannot be read in %s: a fault', async (table) => {
    quietFailedCalls();
    const { service, from } = world(4);
    failCall(from, { table, verb: 'select' });
    await expect(placesOf(service as never, 't-1')).rejects.toThrow(lostOf(`the read of ${table}`));
  });
});

describe('an entry asks them', () => {
  it.each([
    ['takes the last place', 3, 'r-new'],
    ['refuses with both numbers when none is left', 2, { registeredCount: 2, maxParticipants: 2 }],
  ])('%s', async (_, max, answer) => {
    const service = new RegistrationsService(
      world(max) as never,
      {} as never,
      fighterStatusDouble(),
      {} as never,
    );
    const said = await service.create('t-1', { personId: 'anna' }).then(
      (row) => row['id'],
      (thrown: { getResponse(): unknown }) => thrown.getResponse(),
    );
    expect(said).toEqual(
      typeof answer === 'string' ? answer : { reason: 'tournament_full', ...answer },
    );
  });
});
