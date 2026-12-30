import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  correctEnded,
  correctionDoor,
  sendCorrection,
  type CorrectionDoorArgs,
} from './score-correction';

/** When "Correct the score" is open, and the send of one on a bout that has ended (ruling 2054). */
const OPEN: CorrectionDoorArgs = {
  boutStatus: 'paused',
  endReason: null,
  eventOver: false,
  awaitingStart: false,
  duels: false,
  online: true,
  boutWaits: false,
};
const ENDED = { boutStatus: 'completed', endReason: 'time_limit' };

describe('correctionDoor', () => {
  it('is open on a bout in play, with no network and with entries that wait too', () => {
    const queued = { open: true, ended: false };
    expect(correctionDoor(OPEN)).toEqual(queued);
    expect(correctionDoor({ ...OPEN, boutStatus: 'running' })).toEqual(queued);
    expect(correctionDoor({ ...OPEN, online: false, boutWaits: true })).toEqual(queued);
  });

  it('is open on a bout that has ended, sent at once', () => {
    expect(correctionDoor({ ...OPEN, ...ENDED })).toEqual({ open: true, ended: true });
  });

  it.each([
    ['before the Start', { boutStatus: 'scheduled' }, 'scoring.scoreCorrection.notStarted'],
    ['between rounds', { awaitingStart: true }, 'scoring.rounds.startNextRoundFirst'],
    ['between duels', { awaitingStart: true, duels: true }, 'scoring.rounds.startNextDuelFirst'],
    ['on a forfeit', { ...ENDED, endReason: 'forfeit' }, 'scoring.scoreCorrection.recordHolds'],
    [
      'on a black card',
      { ...ENDED, endReason: 'black_card' },
      'scoring.scoreCorrection.recordHolds',
    ],
    ['on a decision', { ...ENDED, endReason: 'override' }, 'scoring.scoreCorrection.recordHolds'],
    ['on a wiped board', { ...ENDED, endReason: 'max_doubles' }, 'scoring.scoreCorrection.wiped'],
    ['ended, no network', { ...ENDED, online: false }, 'scoring.scoreCorrection.endedOffline'],
    ['ended, a hit waits', { ...ENDED, boutWaits: true }, 'scoring.scoreCorrection.endedWaits'],
    ['on a voided bout', { boutStatus: 'voided' }, 'pad.corrections.alreadyClosed'],
    ['on an Event that is over', { eventOver: true }, 'scoring.corrections.eventOver'],
  ])('is shut %s, and says why', (_when, over, why) => {
    expect(correctionDoor({ ...OPEN, ...over })).toEqual({ open: false, why });
  });
});

describe('sendCorrection', () => {
  afterEach(() => vi.unstubAllGlobals());
  const problem = (code: string, status = 400) =>
    new Response(JSON.stringify({ status, code, detail: 'no' }), {
      status,
      headers: { 'content-type': 'application/problem+json' },
    });
  const press = { clientUuid: 'uuid-1', occurredAt: '2026-12-30T10:00:00.000Z' };
  const send = () =>
    sendCorrection(
      '',
      { matchId: 'm1', side: { kind: 'team', id: 'lyon' }, points: 2, sequence: 4, clockTimeMs: 1 },
      press,
    );
  function server(answer: (nth: number) => Response) {
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      if (init?.method !== 'POST') return Response.json([{ sequence: 7 }]);
      bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      return answer(bodies.length);
    });
    return bodies;
  }

  it('sends the press’s own id, so a second press after a lost answer adds nothing', async () => {
    const bodies = server(() => Response.json({ id: 'k-1' }, { status: 201 }));
    await expect(send()).resolves.toMatchObject({ ok: true });
    await send();
    expect(bodies.map((body) => body['clientUuid'])).toEqual(['uuid-1', 'uuid-1']);
    expect(bodies[0]).toMatchObject({ teamId: 'lyon', points: 2, sequence: 4 });
  });

  it('takes the next free number once when its own is taken', async () => {
    const bodies = server((nth) =>
      nth === 1 ? problem('sequence_taken') : Response.json({ id: 'k-1' }, { status: 201 }),
    );
    await expect(send()).resolves.toMatchObject({ ok: true });
    expect(bodies.map((body) => body['sequence'])).toEqual([4, 8]);
  });

  it('hands back any other refusal, and sends nothing again', async () => {
    const bodies = server(() => problem('correction_later_bout_fought', 409));
    await expect(send()).resolves.toMatchObject({ code: 'correction_later_bout_fought' });
    expect(bodies).toHaveLength(1);
  });
});

describe('correctEnded: a correction whose answer was lost', () => {
  afterEach(() => vi.unstubAllGlobals());
  let bouts = 0;
  /** A server that saves by id, as the real one, and loses the answers named. */
  function world({ savesFirst }: { savesFirst: boolean }) {
    const matchId = `bout-${++bouts}`;
    const saved = new Map<string, number>();
    let posts = 0;
    let reads = 0;
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      if (init?.method !== 'POST') {
        reads += 1;
        return Response.json(
          [...saved.keys()].map((client_uuid) => ({ client_uuid, sequence: 1 })),
        );
      }
      const body = JSON.parse(String(init.body)) as { clientUuid: string; points: number };
      const lost = ++posts === 1;
      if ((!lost || savesFirst) && !saved.has(body.clientUuid))
        saved.set(body.clientUuid, body.points);
      if (lost) throw new TypeError('Failed to fetch');
      return Response.json({ id: 'k' }, { status: 201 });
    });
    const press = (points: number) =>
      correctEnded('', {
        matchId,
        side: { kind: 'registration', id: 'red' },
        ...{ points, sequence: 4, clockTimeMs: 1 },
      });
    return { press, given: () => [...saved.values()], reads: () => reads };
  }

  it.each([2, 3])('that the server saved is not given again, pressed as +%s', async (next) => {
    const { press, given } = world({ savesFirst: true });
    await expect(press(2)).resolves.toMatchObject({ ok: false });
    await expect(press(next)).resolves.toBe('landed');
    expect(given()).toEqual([2]);
    // Answered: a third press is a new correction.
    await expect(press(1)).resolves.toMatchObject({ ok: true });
    expect(given()).toEqual([2, 1]);
  });

  it('that never arrived: the next press is the one that counts', async () => {
    const { press, given } = world({ savesFirst: false });
    await press(2);
    await expect(press(3)).resolves.toMatchObject({ ok: true });
    expect(given()).toEqual([3]);
  });

  it('asks nothing more when every answer came', async () => {
    const { press, reads } = world({ savesFirst: true });
    await press(2);
    await press(2);
    const before = reads();
    await press(1);
    expect(reads()).toBe(before);
  });
});
