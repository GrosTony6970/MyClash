/**
 * Locking the referee board tells every referee their duty (ADR-019). A duty that breaks
 * an Impossible rule — the one checker's verdict, through the board's `checkEvent` — refuses
 * the lock unless the organiser sends anyway over exactly the duties it listed (ruling 138:
 * a duty that turned red after the list was shown is never sent unseen). An empty body is
 * still "no Impossible row, go": the e2e lock posts none.
 */
import { BadRequestException, ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { failCall } from '../../common/testing/failing-call';
import { mockSupabase, scopedTo, writesTo } from '../../common/testing/supabase-chain';
import { ZodOrClassValidationPipe } from '../../common/zod-or-class-validation.pipe';
import { AutoAssignController, LockRefereeAssignmentsDto } from './auto-assign.controller';
import { RefereeLockService } from './referee-lock.service';

const clash = (code: string, matchId: string) => ({
  code,
  level: code === 'own_pool' ? 'discouraged' : 'impossible',
  against: { kind: 'match', id: matchId, label: 'Longsword · Pool B' },
  confirmed: false,
});

const entry = (
  level: 'impossible' | 'discouraged',
  personName: string,
  reasons = [clash(level === 'impossible' ? 'fights_overlap' : 'own_pool', 'm-9')],
) => ({
  assignmentId: `ra-${personName}`,
  personId: personName,
  personName,
  unitId: 'pool-1',
  unitName: 'Longsword · Pool A',
  tournamentId: 't-1',
  role: 'arbitre_declarant',
  start: null,
  level,
  reasons,
});

/** The key the refusal gives Marc's duty, as the page sends it back. */
const MARC_KEY = 'pool-1|Marc|arbitre_declarant|fights_overlap:m-9';

function makeController(
  options: {
    conflicts?: ReturnType<typeof entry>[];
    updateError?: { message: string };
    toLock?: object[];
  } = {},
) {
  const supabase = mockSupabase({
    events: { rows: [{ id: 'event-1', organization_id: 'org-1' }] },
    referee_assignments: {
      rows: [
        ...(options.toLock ?? [{ id: 'ra-1' }, { id: 'ra-2' }]).map((row) => ({
          event_id: 'event-1',
          status: 'assigned',
          ...row,
        })),
        { id: 'ra-told', event_id: 'event-1', status: 'confirmed' },
        { id: 'ra-far', event_id: 'event-2', status: 'assigned' },
      ],
    },
  });
  if (options.updateError) {
    failCall(supabase.from, {
      table: 'referee_assignments',
      verb: 'update',
      answer: { data: null, error: options.updateError },
    });
  }
  const notifications = {
    scheduleRefereeAssignmentStarting: vi.fn(),
    scheduleRefereeAssignmentMoved: vi.fn(),
  };
  const follows = { scheduleRefereeStarting: vi.fn() };
  const events = { assignmentChanged: vi.fn() };
  const orgs = { assertOrgRole: vi.fn().mockResolvedValue(undefined) };
  const checkEvent = vi.fn().mockResolvedValue({
    conflicts: options.conflicts ?? [],
    units: [],
    standing: new Map(),
  });
  const lock = new RefereeLockService(
    supabase as never,
    notifications as never,
    follows as never,
    events as never,
    { checkEvent } as never,
  );
  const controller = new AutoAssignController(supabase as never, orgs as never, lock);
  return { controller, supabase, checkEvent, notifications, follows, events, orgs };
}

const REQ = { headers: {} } as never;

/** A refusal, or a loud failure when the call went through. */
const unexpected = (): never => {
  throw new Error('expected a refusal');
};

describe('locking the referee board (ADR-019)', () => {
  it('with no body and no Impossible duty, confirms every assigned row and notifies', async () => {
    const { controller, supabase, checkEvent, notifications, follows, orgs } = makeController({
      conflicts: [entry('discouraged', 'Léa')],
    });

    await expect(controller.lockAssignments('event-1', {}, REQ)).resolves.toEqual({
      confirmed: 2,
      notificationsScheduled: 2,
      notTold: 0,
    });

    expect(orgs.assertOrgRole).toHaveBeenCalled();
    expect(checkEvent).toHaveBeenCalledWith('event-1');
    const [update] = writesTo(supabase, 'referee_assignments');
    expect(update?.row).toEqual({ status: 'confirmed' });
    expect(scopedTo(update, 'event_id')).toBe('event-1');
    expect(scopedTo(update, 'status')).toBe('assigned');
    // Each locked duty gets its referee's alert and his followers': a second lock sets them again.
    expect(notifications.scheduleRefereeAssignmentStarting.mock.calls).toEqual([
      ['ra-1'],
      ['ra-2'],
    ]);
    expect(follows.scheduleRefereeStarting.mock.calls).toEqual([['ra-1'], ['ra-2']]);
  });

  it('tells a referee once for a crew held bout by bout, and nothing for a voided bout', async () => {
    const row = (id: string, status = 'scheduled', role = 'table') => ({
      id,
      person_id: 'marc',
      role,
      pool_id: null,
      match_id: `m-${id}`,
      matches: { pool_id: 'pool-1', status },
    });
    const { controller, notifications, follows, events } = makeController({
      toLock: [row('c'), row('b'), row('a', 'voided'), row('d', 'voided', 'director')],
    });
    await expect(controller.lockAssignments('event-1', {}, REQ)).resolves.toEqual({
      confirmed: 4,
      notificationsScheduled: 1,
      notTold: 0,
    });
    // Never by the row on the voided bout, though its id is the lowest.
    expect(notifications.scheduleRefereeAssignmentStarting.mock.calls).toEqual([['b']]);
    expect(follows.scheduleRefereeStarting.mock.calls).toEqual([['b']]);
    expect(events.assignmentChanged.mock.calls).toEqual([
      ['b', { about: { duty: 'pool:pool-1|table|marc', rowIds: ['b', 'c'] } }],
    ]);
  });

  it('refuses 409 with the Impossible duties only, and locks nothing', async () => {
    const { controller, supabase } = makeController({
      conflicts: [entry('impossible', 'Marc'), entry('discouraged', 'Léa')],
    });

    const error = await controller
      .lockAssignments('event-1', {}, REQ)
      .then(unexpected, (e: unknown) => e as ConflictException);

    expect(error).toBeInstanceOf(ConflictException);
    expect(error.getResponse()).toEqual({
      code: 'referee_lock_impossible',
      message: '1 referee assignment(s) break a rule that has no override',
      conflicts: [
        { ...entry('impossible', 'Marc'), key: MARC_KEY, progress: 'waiting', toCome: true },
      ],
    });
    expect(writesTo(supabase, 'referee_assignments')).toEqual([]);
  });

  it('sends anyway over exactly the duties it listed', async () => {
    const { controller, supabase } = makeController({
      conflicts: [entry('impossible', 'Marc'), entry('discouraged', 'Léa')],
    });

    await controller.lockAssignments('event-1', { confirmedDuties: [MARC_KEY] }, REQ);

    expect(writesTo(supabase, 'referee_assignments')).toHaveLength(1);
  });

  /** The keys a first refusal listed, as the page sends them back. */
  async function keysShown(conflicts: ReturnType<typeof entry>[]): Promise<string[]> {
    const refusal = await makeController({ conflicts })
      .controller.lockAssignments('event-1', {}, REQ)
      .then(unexpected, (e: unknown) => e as ConflictException);
    return (refusal.getResponse() as { conflicts: Array<{ key: string }> }).conflicts.map(
      (c) => c.key,
    );
  }

  it.each([
    [
      'a duty that turned red after the list was shown',
      [entry('impossible', 'Marc'), entry('impossible', 'Anne')],
    ],
    [
      'a new red reason on a duty already listed',
      [
        entry('impossible', 'Marc', [
          clash('fights_overlap', 'm-9'),
          clash('teaches_overlap', 'ws-1'),
        ]),
      ],
    ],
  ])('refuses again, with the whole list, over %s', async (_l, later) => {
    const shown = await keysShown([entry('impossible', 'Marc')]);
    const { controller, supabase } = makeController({ conflicts: later });

    const error = await controller
      .lockAssignments('event-1', { confirmedDuties: shown }, REQ)
      .then(unexpected, (e: unknown) => e as ConflictException);

    expect(error.getResponse()).toMatchObject({
      code: 'referee_lock_impossible',
      conflicts: later.map((c) => expect.objectContaining({ personId: c.personId })),
    });
    expect(writesTo(supabase, 'referee_assignments')).toEqual([]);
  });

  it('refuses a body it does not know, 400, in the pipe before the handler runs', async () => {
    const pipe = new ZodOrClassValidationPipe();
    const body = { type: 'body' as const, metatype: LockRefereeAssignmentsDto };
    await expect(pipe.transform({ confirm: true }, body)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    // No body at all is still a lock with nothing confirmed.
    await expect(pipe.transform(undefined, body)).resolves.toEqual({});
  });

  it('a failed lock is a plain Error (a 5xx), never "nothing to lock"', async () => {
    const { controller } = makeController({ updateError: { message: 'connection reset' } });
    const failure = controller.lockAssignments('event-1', {}, REQ);
    await expect(failure).rejects.toThrow(
      'Could not lock the referee assignments: connection reset',
    );
    await expect(failure).rejects.not.toHaveProperty('status');
  });

  it('the unlock reopens every locked row, sends nothing and touches no alert (ruling 220)', async () => {
    const { controller, supabase, notifications, follows, events } = makeController();

    // This double says "1 row" to each of the three turns of the unlock (`referee-lock.service.test.ts`).
    await expect(controller.unlockAssignments('event-1', REQ)).resolves.toEqual({ reopened: 3 });

    const updates = writesTo(supabase, 'referee_assignments');
    expect(updates).toHaveLength(3);
    for (const update of updates) {
      expect(update.row).toEqual({ status: 'assigned' });
      expect(scopedTo(update, 'event_id')).toBe('event-1');
      expect(scopedTo(update, 'status')).toBe('confirmed');
    }
    // The alerts wait: the check asked when each one fires is what keeps them silent.
    expect(notifications.scheduleRefereeAssignmentStarting).not.toHaveBeenCalled();
    expect(follows.scheduleRefereeStarting).not.toHaveBeenCalled();
    expect(events.assignmentChanged).not.toHaveBeenCalled();
  });

  it('a failed unlock is a plain Error (a 5xx)', async () => {
    const { controller } = makeController({ updateError: { message: 'connection reset' } });
    const failure = controller.unlockAssignments('event-1', REQ);
    await expect(failure).rejects.toThrow(
      'Could not unlock the referee assignments: connection reset',
    );
    await expect(failure).rejects.not.toHaveProperty('status');
  });
});
