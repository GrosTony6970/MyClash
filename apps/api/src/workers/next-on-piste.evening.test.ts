/**
 * An evening that runs past midnight: Alice (`m4-red`) fights the bronze bout, planned at 00:05 after the final
 * of 23:50. The piste is on its evening until 06:00 (ruling 154), as the screens of the hall are. `24:05` is
 * 00:05 of the next day (`at`).
 */
import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { at, boutRow } from './alert-at-piste.fixtures';
import { pisteDay } from './next-on-piste.fixtures';

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(at('07:00')), toFake: ['Date'] });
  vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const SOON = 'LSW-P4-M04 starts soon.';
const NEXT = 'You are next on Piste 2: LSW-P4-M04.';
const LATE = 'Piste 2 is running late: 2 bouts before yours. We will tell you when you are next.';

describe('a bout planned after midnight', () => {
  it('is next when the final before it starts', async () => {
    const day = pisteDay([boutRow('m3', '23:50'), boutRow('m4', '24:05')]);
    await day.plan();
    await day.start('23:52', 'm3');
    await day.until('24:30');

    expect(day.readBy('m4-red')).toEqual([['23:52:15', NEXT]]);
  });

  it('is late when the bouts of the evening are', async () => {
    const day = pisteDay([boutRow('m2', '23:30'), boutRow('m3', '23:40'), boutRow('m4', '24:05')]);
    await day.plan();
    await day.start('23:50', 'm2');
    await day.end('24:08', 'm2');
    await day.start('24:10', 'm3');
    await day.until('24:30');

    expect(day.readBy('m4-red')).toEqual([
      ['23:55:00', LATE],
      ['00:10:15', NEXT],
    ]);
  });
});

it('a bout planned before midnight is next when the one before it starts after midnight', async () => {
  const day = pisteDay([boutRow('m2', '23:20'), boutRow('m3', '23:30'), boutRow('m4', '23:40')]);
  await day.plan();
  await day.start('23:22', 'm2');
  await day.start('24:15', 'm3');
  await day.until('24:30');

  expect(day.readBy('m4-red').at(-1)).toEqual(['00:15:15', NEXT]);
});

// The final waits on Piste 2, where nobody has fought since 23:45, for the semi-final of Piste 1. No "next" is
// needed: its planned ring was due at 23:30 and had nobody to tell, so it rings with the names.
it('the Fighters of a late final are told as soon as they are known, whatever its piste did', async () => {
  const semi = {
    lice_id: 'piste-1',
    lices: { name: 'Piste 1', events: { timezone: 'Europe/Paris' } },
  };
  const day = pisteDay([
    boutRow('m1', '23:20'),
    boutRow('m2', '23:20', semi),
    boutRow('m4', '23:40', { red_registration_id: null, blue_registration_id: null }),
  ]);
  await day.plan();
  await day.start('23:35', 'm1');
  await day.end('23:45', 'm1');
  await day.start('24:10', 'm2');
  await day.end('24:20', 'm2');
  // The semi-final sends its winner in, and the check of new names finds him (`name-arrivals`).
  Object.assign(day.bout('m4'), {
    red_registration_id: 'reg-m4-red',
    blue_registration_id: 'reg-m4-blue',
  });
  await day.seam.refreshNames([{ matchId: 'm4', registrationId: 'reg-m4-red' }]);
  await day.settled();
  await day.until('24:30');

  expect(day.readBy('m4-red')).toEqual([['00:20:00', SOON]]);
});

/** The last bouts of the evening were never fought, and the hall is empty. Nobody is called in the night. */
describe('at half past midnight, on a piste nobody fights on any more', () => {
  const left = (m3: string) => [boutRow('m3', m3), boutRow('m4', '18:10'), boutRow('m5', '18:20')];

  it('the organiser moves one of them to the next day: the other is not next', async () => {
    const day = pisteDay(left('18:00'));
    await day.plan();
    await day.start('18:01', 'm3');
    await day.end('18:09', 'm3');
    await day.move('24:30', { m5: { scheduled_at: at('33:00') } });
    await day.until('29:00');

    expect(day.readBy('m4-red')).toEqual([['18:00:00', SOON]]);
  });

  // The review of this rule: an end is stamped "now" by whoever closes the bout.
  it.each([
    ['closed by a forfeit', { end_reason: 'forfeit' }],
    ['ended on its clock', {}],
  ])('a bout started at 18:01 and forgotten, %s then: the same', async (_, how) => {
    const day = pisteDay(left('18:00'));
    await day.plan();
    await day.start('18:01', 'm3');
    await day.end('24:31', 'm3', how);
    await day.until('29:00');

    expect(day.readBy('m4-red')).toEqual([['18:00:00', SOON]]);
  });

  it('a bout over at 18:09, opened again and ended again: the same', async () => {
    const day = pisteDay(left('18:00'));
    await day.plan();
    await day.start('18:01', 'm3');
    await day.end('18:09', 'm3');
    await day.write('24:30', 'm3', { status: 'paused' });
    await day.end('24:31', 'm3');
    await day.until('29:00');

    expect(day.readBy('m4-red')).toEqual([['18:00:00', SOON]]);
  });

  it('a bout nobody ended, and a forfeit entered then: the same', async () => {
    const day = pisteDay(left('18:00'));
    await day.plan();
    await day.start('18:01', 'm3');
    await day.end('24:31', 'm5', { end_reason: 'no_show' });
    await day.until('29:00');

    expect(day.readBy('m4-red')).toEqual([['18:00:00', SOON]]);
  });
});
