import { describe, expect, it } from 'vitest';
import { wasAttended, type AttendedBout } from './attended-bout';

const at = (time: string) => `2026-05-02T${time}:00.000Z`;
/** A bout planned at 11:00 that ended with no Start. */
const bout = (over: Partial<AttendedBout> = {}): AttendedBout => ({
  status: 'completed',
  scheduledAt: at('11:00'),
  startedAt: null,
  endedAt: at('11:06'),
  endReason: null,
  ...over,
});

describe('did somebody come to this bout?', () => {
  it.each<[string, Partial<AttendedBout>, boolean]>([
    ['it waits', { status: 'scheduled', endedAt: null }, false],
    ['it is being fought', { status: 'running', endedAt: null }, true],
    ['it is paused', { status: 'paused', endedAt: null }, true],
    ['it was voided', { status: 'voided' }, false],
    ['a result typed by hand, hours early or late', { endedAt: at('08:00') }, true],
    ['started, then forfeited', { startedAt: at('11:00'), endReason: 'forfeit' }, true],
    ['a Fighter marked absent at 08:00', { endedAt: at('08:00'), endReason: 'forfeit' }, false],
    ['the same by a black card', { endedAt: at('08:00'), endReason: 'black_card' }, false],
    ['a no-show, entered at the table at 11:06', { endReason: 'forfeit' }, true],
    ['entered half an hour before', { endedAt: at('10:30'), endReason: 'forfeit' }, true],
    ['entered a minute earlier than that', { endedAt: at('10:29'), endReason: 'forfeit' }, false],
    ['a forfeit of a bout that had no time', { scheduledAt: null, endReason: 'forfeit' }, false],
  ])('%s', (_, over, attended) => {
    expect(wasAttended(bout(over))).toBe(attended);
  });
});
