import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import { mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { PhaseReadsController } from './phase-reads.controller';
import { removalCounts } from './removal-counts';

type Deps = ConstructorParameters<typeof PhaseReadsController>;

/** What a delete takes with it, said before it (UX U20). Two phases here, and another Tournament. */
const T = 't-1';
const bout = (id: string, phase_id: string, scheduled_at: string | null) => ({
  ...{ id, phase_id, scheduled_at },
});
/** A duty on a Pool, or on a bout. The double reads a filter on an embed as a column of its name. */
const on = (what: 'pools' | 'matches', phase_id: string) => ({
  ...{ id: `${what}-${phase_id}`, [`${what}.phase_id`]: phase_id },
});
const world = () =>
  mockSupabase({
    phases: {
      rows: [
        { id: 'pool', tournament_id: T },
        { id: 'bracket', tournament_id: T },
        { id: 'other', tournament_id: 't-2' },
      ],
    },
    registrations: { rows: ['a', 'b', 'c'].map((id) => ({ id, tournament_id: T })) },
    teams: { rows: [{ id: 'team', tournament_id: 't-2' }] },
    pools: { rows: ['pool', 'pool', 'other'].map((phase_id, n) => ({ id: `p${n}`, phase_id })) },
    matches: {
      rows: [
        bout('m1', 'pool', '2027-05-22T09:00:00Z'),
        bout('m2', 'pool', null),
        bout('m3', 'bracket', '2027-05-22T15:00:00Z'),
        bout('m4', 'other', '2027-05-22T15:00:00Z'),
      ],
    },
    referee_assignments: {
      rows: [
        on('pools', 'pool'),
        on('matches', 'pool'),
        on('matches', 'bracket'),
        on('pools', 'other'),
      ],
    },
  });

/** The question before a withdrawal: the bouts it forfeits, by their one owner (UX U13). */
it('counts the Pool and Swiss bouts a withdrawal forfeits, a halted one too', async () => {
  const side = (id: string, phase_id: string, status: string, red: string) => ({
    ...{ id, phase_id, status, red_registration_id: red, blue_registration_id: 'r-ben' },
  });
  const tables = {
    phases: {
      rows: ['pool', 'swiss', 'single_elim'].map((type) => ({ id: type, type, tournament_id: T })),
    },
    matches: {
      rows: [
        side('m1', 'pool', 'completed', 'r-ana'),
        side('m2', 'pool', 'paused', 'r-ana'),
        side('m3', 'swiss', 'scheduled', 'r-ana'),
        side('m4', 'single_elim', 'scheduled', 'r-ana'),
        side('m5', 'pool', 'scheduled', 'r-cleo'),
      ],
    },
  };
  const db = mockSupabase(tables, { swiss_phase_over: () => ({ data: false, error: null }) });
  const controller = new PhaseReadsController(...([{}, db, {}, {}, {}] as never as Deps));
  // Who may ask is `phase-reads.controller.test.ts`'s.
  const door = controller as unknown as { assertMember: () => Promise<void> };
  vi.spyOn(door, 'assertMember').mockResolvedValue(undefined);
  await expect(controller.boutsLeft(T, 'r-ana', {} as never)).resolves.toEqual({ bouts: 2 });
});

describe('what a delete takes with it', () => {
  it('the whole Tournament: its entries, and each phase', async () => {
    const { service, from } = world();
    await expect(removalCounts(service as never, T)).resolves.toEqual({
      ...{ entries: 3, pools: 2, bouts: 3, timedBouts: 2, duties: 3 },
    });
    expect(selectsFor(from, 'referee_assignments')).toEqual([
      'id, pools!inner(phase_id)',
      'id, matches!inner(phase_id)',
    ]);
  });

  it('one phase: that phase alone, and no entry', async () => {
    const { service } = world();
    await expect(removalCounts(service as never, T, 'pool')).resolves.toEqual({
      ...{ entries: 0, pools: 2, bouts: 2, timedBouts: 1, duties: 2 },
    });
  });

  it("another Tournament's phase counts nothing", async () => {
    const { service } = world();
    await expect(removalCounts(service as never, T, 'other')).resolves.toEqual({
      ...{ entries: 0, pools: 0, bouts: 0, timedBouts: 0, duties: 0 },
    });
  });
});
