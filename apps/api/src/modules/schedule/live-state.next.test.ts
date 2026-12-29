import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { ANONYMOUS_USER_ID } from '../../common/auth/request-user';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { LiveStateService } from './live-state.service';

/**
 * Which bout the hall is told is next on a piste. 10:46 in New York on day 1 of the Event: Alice's bout
 * was planned at 10:45 and has not started.
 */
const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const NOW = '2026-06-06T14:46:00.000Z';
/** A time of day in New York (UTC-4), as PostgREST writes it. */
const at = (hhmm: string, day = '2026-06-06') => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(2026, 5, Number(day.slice(8)), h! + 4, m))
    .toISOString()
    .replace('.000Z', '+00:00');
};
type Bout = Record<string, unknown>;
const bout = (id: string, scheduledAt: string | null, over: Bout = {}): Bout => ({
  id,
  lice_id: 'l1',
  status: 'scheduled',
  scheduled_at: scheduledAt,
  started_at: null,
  // Every write of a bout stamps it (0181).
  updated_at: over['started_at'] ?? scheduledAt,
  match_number_label: id,
  phases: { tournaments: { name: 'T', status: 'running' } },
  'phases.tournaments.status': 'running',
  ...over,
});
const fought = (id: string, scheduledAt: string, over: Bout = {}) =>
  bout(id, scheduledAt, { status: 'completed', started_at: scheduledAt, ...over });

function board(bouts: Bout[]) {
  const db = mockSupabase({
    events: {
      rows: [
        {
          id: EVENT_ID,
          start_date: '2026-06-06',
          timezone: 'America/New_York',
          status: 'published',
          organization_id: 'org-1',
        },
      ],
    },
    lices: {
      rows: ['l1', 'l2'].map((id, i) => ({ id, event_id: EVENT_ID, name: id, sort_order: i })),
    },
    event_programme_blocks: { rows: [] },
    matches: { rows: bouts },
  });
  const orgs = { assertOrgRole: vi.fn(() => Promise.reject(new ForbiddenException('no'))) };
  const live = new LiveStateService(db as never, orgs as never);
  const piste = async () =>
    (await live.getLiveState(EVENT_ID, { userId: ANONYMOUS_USER_ID, staff: null })).lices[0];
  const next = async () => (await piste())?.nextMatch?.id ?? null;
  const onNow = async () => (await piste())?.runningMatch?.id ?? null;
  return { db, next, onNow };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the next bout of a piste', () => {
  it.each<[string, string | null, Bout[]]>([
    [
      'is the one due a minute ago, not the one after it',
      'alice',
      [fought('m1', at('10:38')), bout('alice', at('10:45')), bout('m3', at('10:52'))],
    ],
    [
      'is the one after the bout being fought',
      'alice',
      [
        bout('m1', at('10:38'), { status: 'running', started_at: at('10:40') }),
        bout('alice', at('10:45')),
        bout('m3', at('10:52')),
      ],
    ],
    [
      'is not a bout that two later ones have gone before',
      'm4',
      [
        bout('skipped', at('10:20')),
        fought('m2', at('10:27')),
        bout('m3', at('10:34'), { status: 'running', started_at: at('10:40') }),
        bout('m4', at('10:41')),
      ],
    ],
    [
      'is that skipped bout once nothing else waits today',
      'skipped',
      [
        bout('skipped', at('10:20')),
        fought('m2', at('10:27')),
        fought('m3', at('10:34')),
        bout('tomorrow', at('09:00', '2026-06-07')),
      ],
    ],
    [
      "is today's, not one left unplayed yesterday",
      'alice',
      [bout('yesterday', at('16:00', '2026-06-05')), bout('alice', at('10:45'))],
    ],
    [
      'is the first of tomorrow when today is over',
      'tomorrow',
      [
        bout('yesterday', at('16:00', '2026-06-05')),
        fought('m1', at('10:20')),
        bout('tomorrow', at('09:00', '2026-06-07')),
      ],
    ],
    [
      'is not one of a Tournament that is completed',
      'm3',
      [
        bout('closed', at('10:40'), {
          phases: { tournaments: { name: 'T', status: 'completed' } },
          'phases.tournaments.status': 'completed',
        }),
        bout('m3', at('10:52')),
      ],
    ],
    [
      'is the late one, whatever two later bouts did on another piste',
      'late',
      [
        bout('late', at('10:20')),
        fought('x2', at('10:27'), { lice_id: 'l2' }),
        fought('x3', at('10:34'), { lice_id: 'l2' }),
        bout('m4', at('10:41')),
      ],
    ],
    [
      'is the late one when the two after it were forfeited from afar',
      'late',
      [
        bout('late', at('10:20')),
        fought('m2', at('10:27'), { started_at: null }),
        fought('m3', at('10:34'), { started_at: null }),
        bout('m4', at('10:41')),
      ],
    ],
    ['is none when every bout is over', null, [fought('m1', at('10:20'))]],
  ])('%s', async (_, expected, bouts) => {
    expect(await board(bouts).next()).toBe(expected);
  });

  // The evening ends at 06:00 (ruling 154): at ten past midnight the last bouts of Saturday still wait.
  it('is still of the evening at ten past midnight', async () => {
    vi.setSystemTime(new Date('2026-06-07T04:10:00.000Z'));
    const sunday = bout('sunday', at('09:00', '2026-06-07'));
    expect(await board([sunday, bout('final', at('23:50'))]).next()).toBe('final');
    // One planned at 00:05 is of that evening too.
    expect(await board([sunday, bout('late', at('00:05', '2026-06-07'))]).next()).toBe('late');
  });

  it("reads the Event's day in its zone, and whether a bout started", async () => {
    const { db, next } = board([bout('alice', at('10:45'))]);
    await next();
    const [full, light] = selectsFor(db.from, 'matches');
    expect(full).toContain('started_at');
    // No name: a hidden Tournament's bout is read here too, and never answered.
    expect(light).toBe('id,lice_id,status,scheduled_at,started_at,match_number_label');
    // From 06:00 to 06:00, in New York.
    expect(filtersFor(db.from, 'matches', 'gte')).toEqual([
      ['scheduled_at', '2026-06-06T10:00:00.000Z'],
    ]);
    expect(filtersFor(db.from, 'matches', 'lt')).toEqual([
      ['scheduled_at', '2026-06-07T10:00:00.000Z'],
    ]);
  });
});

/** The bout the hall is told is being fought: the piste TV's rule (`pisteBoard`). */
describe('the bout being fought on a piste', () => {
  const yesterday = at('17:00', '2026-06-05');
  const live = (id: string, planned: string, started: string, status = 'running') =>
    bout(id, planned, { status, started_at: started });

  it.each<[string, string | null, Bout[]]>([
    [
      'is not one left running yesterday, while a bout of today waits',
      null,
      [live('forgotten', yesterday, yesterday), bout('alice', at('10:45'))],
    ],
    [
      "is today's, not the one left running yesterday",
      'm1',
      [live('forgotten', yesterday, yesterday), live('m1', at('10:38'), at('10:40'))],
    ],
    [
      'is one planned yesterday and fought today',
      'late',
      [live('late', yesterday, at('10:30')), bout('alice', at('10:45'))],
    ],
    [
      'is one halted yesterday and resumed today',
      'resumed',
      [
        { ...live('resumed', yesterday, yesterday), updated_at: at('10:40') },
        bout('alice', at('10:45')),
      ],
    ],
    [
      'is one that is halted',
      'm1',
      [live('m1', at('10:38'), at('10:40'), 'paused'), bout('alice', at('10:45'))],
    ],
  ])('%s', async (_, expected, bouts) => {
    const hall = board(bouts);
    expect(await hall.onNow()).toBe(expected);
    if (bouts.some((b) => b['id'] === 'alice')) expect(await hall.next()).toBe('alice');
  });
});
