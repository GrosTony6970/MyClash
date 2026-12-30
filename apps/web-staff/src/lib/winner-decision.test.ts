import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db, type OutboxEntry, type OutboxKind } from '../offline/db';
import { decideWhenSent, decisionBody, decisionShut } from './winner-decision';

/** When "Decide the winner" is open, and what must be sent before it (rulings 2055, 2056). */
describe('decisionShut', () => {
  const open = { boutStatus: 'paused', endReason: null, eventOver: false, online: true };

  it.each(['running', 'paused', 'completed'])('is open on a %s bout', (boutStatus) => {
    expect(decisionShut({ ...open, boutStatus })).toBeNull();
  });

  it.each([
    ['before the Start', { boutStatus: 'scheduled' }, 'scoring.decision.notStarted'],
    ['with no network', { online: false }, 'scoring.decision.offline'],
    ['on a forfeit', { endReason: 'forfeit' }, 'scoring.decision.recordHolds'],
    ['on a bout decided already', { endReason: 'override' }, 'scoring.decision.recordHolds'],
    ['on a voided bout', { boutStatus: 'voided' }, 'pad.corrections.alreadyClosed'],
    ['on an Event that is over', { eventOver: true }, 'scoring.corrections.eventOver'],
  ])('is shut %s, and says why', (_when, over, why) => {
    expect(decisionShut({ ...open, ...over })).toBe(why);
  });
});

it('names the side that loses, the reason, and no score', () => {
  expect(decisionBody({ kind: 'registration', id: 'ben' }, ' Two hits not seen ')).toEqual({
    forfeitingRegistrationId: 'ben',
    reason: 'referee_decision',
    canContinue: undefined,
    note: 'Two hits not seen',
  });
  expect(decisionBody({ kind: 'team', id: 'paris' }, 'x')).toMatchObject({
    forfeitingTeamId: 'paris',
  });
});

describe('decideWhenSent', () => {
  beforeEach(() => Promise.all([db.outbox.clear(), db.rejected.clear(), db.undone.clear()]));
  const row = (kind: OutboxKind, matchId = 'm1') =>
    ({
      kind,
      matchId,
      clientUuid: `${matchId}-${kind}`,
      sequence: 1,
      occurredAt: '',
    }) as OutboxEntry;
  const engine = (drain = async () => undefined) => ({ drain: vi.fn(drain) });

  it('sends the queue first, then the decision', async () => {
    await db.outbox.add(row('exchange'));
    const sent: string[] = [];
    const drain = engine(async () => {
      sent.push('queue');
      await db.outbox.clear();
      return undefined;
    });
    await expect(
      decideWhenSent('m1', drain, async () => {
        sent.push('decision');
        return 'done';
      }),
    ).resolves.toBe('done');
    expect(sent).toEqual(['queue', 'decision']);
  });

  it.each(['exchange', 'penalty', 'correction', 'protest', 'press', 'round', 'level'] as const)(
    'sends nothing while a %s still waits, or is in Review',
    async (kind) => {
      const send = vi.fn(async () => 'done');
      await db.outbox.add(row(kind));
      await expect(decideWhenSent('m1', engine(), send)).resolves.toBe('waits');
      await db.outbox.clear();
      await db.rejected.add({ ...row(kind), rejectedReason: 'no' } as never);
      await expect(decideWhenSent('m1', engine(), send)).resolves.toBe('waits');
      expect(send).not.toHaveBeenCalled();
    },
  );

  it('sends nothing while an undo of this bout is not settled with the server', async () => {
    const send = vi.fn(async () => 'done');
    await db.undone.add({ clientUuid: 'h1', matchId: 'm2', undoneAt: 1 });
    await expect(decideWhenSent('m1', engine(), send)).resolves.toBe('done');
    await db.undone.add({ clientUuid: 'h2', matchId: 'm1', undoneAt: 1 });
    await expect(decideWhenSent('m1', engine(), send)).resolves.toBe('waits');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('is not held by another bout, nor by a change of fighter', async () => {
    await db.outbox.bulkAdd([row('exchange', 'm2'), row('lineup'), row('orders')]);
    await expect(decideWhenSent('m1', engine(), async () => 'done')).resolves.toBe('done');
  });
});
