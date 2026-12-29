import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { StaffService } from './staff.service';
import { ANON, LICE, displayRow } from './staff.service.display.fixtures';

/**
 * The day of a piste, on the two reads a hall screen follows: the NEXT bout of the bout on screen (its
 * tile, and the jump five seconds after the end), and the bout on the piste. Saturday's last bout was
 * never fought. On Sunday the screens went to it, before the bout of Sunday that waits.
 */
const NEW_YORK = 'America/New_York';
const [SATURDAY, SUNDAY] = ['2026-06-06', '2026-06-07'];
/** A time of day in New York (UTC-4), as PostgREST writes it. */
const at = (hhmm: string, day = SUNDAY) =>
  new Date(`${day}T${hhmm}:00-04:00`).toISOString().replace('.000Z', '+00:00');

type Row = Record<string, unknown>;
const EVENT = { id: 'ev', slug: 'open', name: 'Open', status: 'running', timezone: NEW_YORK };
const PISTE = { id: LICE, name: 'Piste 1', event_id: 'ev', sort_order: 0, events: EVENT };
const bout = (id: string, scheduled_at: string | null, over: Row = {}): Row =>
  displayRow(id, {
    ...{ lice_id: LICE, lices: PISTE, scheduled_at, started_at: null, match_number_label: id },
    // Every write of a bout stamps it (0181): the last press of its clock too.
    ...{ updated_at: over['started_at'] ?? scheduled_at, ended_at: null },
    ...over,
  });
const running = (id: string, time: string | null, over: Row = {}) =>
  bout(id, time, { status: 'running', started_at: time, ...over });
const fought = (id: string, time: string, over: Row = {}) =>
  bout(id, time, { status: 'completed', started_at: time, ...over });
const closed: Row = {
  phases: { tournaments: { id: 't-2', name: 'T', weapon: 'sabre', status: 'completed' } },
  'phases.tournaments.status': 'completed',
};

function piste(rows: Row[]) {
  const db = mockSupabase({
    matches: { rows },
    lices: { rows: [PISTE] },
    events: { rows: [{ ...EVENT, organization_id: 'org', event_kind: 'standard' }] },
    tournaments: { rows: [] },
    match_weapons: { rows: [] },
    match_lineups: { rows: [] },
  });
  const staff = new StaffService(db as never, {} as never, {} as never, {} as never);
  return {
    db,
    nextOf: async (id: string) =>
      ((await staff.getPublicMatchDisplay(id, ANON)) as { nextMatchId: string | null }).nextMatchId,
    current: async () => {
      const board = (await staff.getPublicLiceCurrent('open', 'Piste 1', ANON)) as {
        current: { id: string } | null;
        queue: Array<{ id: string }>;
      };
      return [board.current?.id ?? null, ...board.queue.map((row) => row.id)];
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(at('10:46')));
});
afterEach(() => {
  vi.useRealTimers();
});

const LEFT_OVER = bout('saturday', at('18:00', SATURDAY));

describe('the next bout of the bout on a hall screen', () => {
  it.each<[string, string | null, Row[]]>([
    ['is of its own day, not one left unfought the day before', 'b', [bout('b', at('10:50'))]],
    ['is none when its day is over', null, [bout('monday', at('09:00', '2026-06-08'))]],
    [
      'is the lowest number of two at one time',
      'M2',
      [bout('M10', at('11:00')), bout('M2', at('11:00'))],
    ],
    [
      'is the one being fought on the piste',
      'b',
      [bout('a', at('10:48')), running('b', at('10:50'))],
    ],
    [
      'is not one left paused the day before',
      'b',
      [
        bout('paused', at('17:00', SATURDAY), {
          status: 'paused',
          started_at: at('17:01', SATURDAY),
        }),
        bout('b', at('10:50')),
      ],
    ],
    [
      'is not a skipped bout while another one waits',
      'd',
      [bout('skipped', at('10:20')), fought('c', at('10:30')), bout('d', at('10:50'))],
    ],
    ['is one with no time when no other waits that day', 'no-time', [bout('no-time', null)]],
    [
      'is not one of a Tournament that is completed',
      'c',
      [bout('b', at('10:48'), closed), bout('c', at('10:50'))],
    ],
  ])('%s', async (_, expected, others) => {
    const shown = fought('shown', at('10:40'));
    expect(await piste([LEFT_OVER, shown, ...others]).nextOf('shown')).toBe(expected);
  });

  // Planned at 23:40, the final ends at ten past midnight: the day is the plan's, not the clock's.
  it('stays on the evening of a bout that runs past midnight', async () => {
    vi.setSystemTime(new Date(at('00:10')));
    const late = piste([
      running('final', at('23:40', SATURDAY)),
      bout('bronze', at('23:50', SATURDAY)),
      bout('sunday', at('09:00')),
    ]);
    expect(await late.nextOf('final')).toBe('bronze');
  });

  // Planned on Saturday at 17:00, fought on Sunday at 10:30: it is one of Sunday's.
  it('is of the day the bout is fought, whatever day it was planned on', async () => {
    const moved = { started_at: at('10:30') };
    const others = [LEFT_OVER, bout('b', at('10:50'))];
    for (const shown of [
      fought('late', at('17:00', SATURDAY), moved),
      running('late', at('17:00', SATURDAY), moved),
      // Halted on Saturday evening, resumed on Sunday: its start stays Saturday's.
      running('late', at('17:00', SATURDAY), { updated_at: at('10:30') }),
      fought('late', at('17:00', SATURDAY), { ended_at: at('10:45') }),
    ]) {
      expect(await piste([shown, ...others]).nextOf('late')).toBe('b');
    }
  });

  // 00:05 is a time of Saturday's evening, as ten past midnight is (ruling 154).
  it('goes on to a bout planned after midnight, and stops there', async () => {
    const rows = [
      fought('final', at('23:50', SATURDAY)),
      bout('bronze', at('00:05')),
      bout('sunday', at('09:00')),
    ];
    expect(await piste(rows).nextOf('final')).toBe('bronze');
    expect(await piste([...rows.slice(2), fought('bronze', at('00:05'))]).nextOf('bronze')).toBe(
      null,
    );
  });

  it('reads an Event with no times at all as one list', async () => {
    const untimed = [running('1', null, { started_at: at('10:30') }), bout('2', null)];
    expect(await piste(untimed).nextOf('1')).toBe('2');
  });

  it('reads the zone, and the bouts started that day in it', async () => {
    const { db, nextOf } = piste([fought('shown', at('10:40'))]);
    await nextOf('shown');
    const [display, open, over] = selectsFor(db.from, 'matches');
    expect(display).toContain('lices(id,name,events(id,slug,name,status,timezone))');
    expect(open).toContain('started_at');
    expect(over).toBe('id,lice_id,status,scheduled_at,started_at,match_number_label');
    // From 06:00 to 06:00, in New York.
    expect(filtersFor(db.from, 'matches', 'gte')).toEqual([
      ['scheduled_at', '2026-06-07T10:00:00.000Z'],
    ]);
    expect(filtersFor(db.from, 'matches', 'lt')).toEqual([
      ['scheduled_at', '2026-06-08T10:00:00.000Z'],
    ]);
  });
});

describe('the bout on a piste', () => {
  it.each<[string, Array<string | null>, Row[]]>([
    [
      "is the first of today's that wait, then the others by turn",
      ['a', 'b', 'monday'],
      [bout('monday', at('09:00', '2026-06-08')), bout('b', at('10:52')), bout('a', at('10:45'))],
    ],
    [
      'is the lowest number of two at one time',
      ['M2', 'M10'],
      [bout('M10', at('11:00')), bout('M2', at('11:00'))],
    ],
    [
      'is the one being fought, not one halted before it',
      ['b', 'c'],
      [
        bout('a', at('10:30'), { status: 'paused', started_at: at('10:31') }),
        running('b', at('10:40')),
        bout('c', at('10:50')),
      ],
    ],
    [
      'is being fought, and one it went before with another is not next',
      ['c', 'd', 'skipped'],
      [
        bout('skipped', at('10:20')),
        fought('b', at('10:30')),
        running('c', at('10:40')),
        bout('d', at('10:50')),
      ],
    ],
    [
      'is one of yesterday that is fought today',
      ['late', 'a'],
      [running('late', at('17:00', SATURDAY), { started_at: at('10:30') }), bout('a', at('10:50'))],
    ],
    [
      'is one of yesterday that was resumed today, after two bouts of today',
      ['resumed', 'a'],
      [
        running('resumed', at('17:00', SATURDAY), { updated_at: at('10:44') }),
        fought('m1', at('10:20')),
        fought('m2', at('10:30')),
        bout('a', at('10:50')),
      ],
    ],
    [
      'is not one left running yesterday while a bout of today waits',
      ['a'],
      [running('forgotten', at('17:00', SATURDAY)), bout('a', at('10:50'))],
    ],
  ])('%s', async (_, expected, rows) => {
    const [first, ...queue] = await piste([LEFT_OVER, ...rows]).current();
    expect(first).toBe(expected[0]);
    // What is left from the day before comes last.
    expect(queue).toEqual([...expected.slice(1), 'saturday']);
  });

  it('is the one left from the day before when nothing else waits', async () => {
    expect(await piste([LEFT_OVER]).current()).toEqual(['saturday']);
  });

  it('is still the evening’s at ten past midnight', async () => {
    vi.setSystemTime(new Date(at('00:10')));
    const rows = [bout('sunday', at('09:00')), bout('final', at('23:50', SATURDAY))];
    expect(await piste(rows).current()).toEqual(['final', 'sunday']);
  });

  it('is one planned after midnight before those of the morning, and not at ten the next day', async () => {
    const rows = [bout('sunday', at('10:50')), bout('bronze', at('00:05'))];
    expect(await piste(rows).current()).toEqual(['sunday', 'bronze']);
    vi.setSystemTime(new Date(at('23:58', SATURDAY)));
    expect(await piste(rows).current()).toEqual(['bronze', 'sunday']);
  });
});
