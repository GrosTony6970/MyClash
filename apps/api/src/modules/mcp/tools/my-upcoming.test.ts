import { describe, expect, it, vi } from 'vitest';
import type { UpcomingItem } from '../../me/me-events.service';
import { myUpcoming } from './my-upcoming';
import { expectNoRawIds } from './no-raw-ids.test-helper';

const caller = { userId: 'user-1', email: 'a@b.c', clientId: 'c' };

const item = {
  kind: 'fight',
  eventId: '00000001-aaaa-4bbb-8ccc-000000000001',
  eventSlug: 'fal-2026',
  eventName: 'FAL 2026',
  eventTimezone: 'Europe/Paris',
  scheduledAt: '2026-03-14T09:00:00Z',
  matchId: '00000002-aaaa-4bbb-8ccc-000000000002',
  roundCode: 'LSW-P4-M01',
  tournamentName: 'Longsword',
  poolName: 'Pool 4',
  liceName: 'Lice A',
  // A Match of her team, Lyon Blades (slice 1c-2b): the model says "your team".
  opponentName: 'Paris Sabres',
  teamName: 'Lyon Blades',
  isRed: true,
  role: null,
} satisfies UpcomingItem;

describe('my_upcoming', () => {
  it('maps each item to names and times, dropping the event and match ids', async () => {
    const getUpcoming = vi.fn().mockResolvedValue({ items: [item], partial: false });
    const result = await myUpcoming(caller, { meEvents: { getUpcoming } } as never, 5);

    expect(getUpcoming).toHaveBeenCalledWith({ userId: 'user-1', staff: null }, 5);
    expect(result).toEqual({
      upcoming: [
        {
          kind: 'fight',
          eventName: 'FAL 2026',
          eventSlug: 'fal-2026',
          timezone: 'Europe/Paris',
          start: '2026-03-14T09:00:00Z',
          roundCode: 'LSW-P4-M01',
          tournamentName: 'Longsword',
          poolName: 'Pool 4',
          liceName: 'Lice A',
          opponentName: 'Paris Sabres',
          team: 'Lyon Blades',
          isRed: true,
          role: null,
        },
      ],
      partial: false,
    });
    expectNoRawIds(result);
  });

  // Ruling 1143: Anna fights at two Events and one could not be read. She hears of the other's
  // bout, and that some Events are missing.
  it('says so when an Event could not be read, and keeps the others', async () => {
    const getUpcoming = vi.fn().mockResolvedValue({ items: [item], partial: true });
    const result = await myUpcoming(caller, { meEvents: { getUpcoming } } as never, 5);
    expect(result.upcoming.map((bout) => bout.roundCode)).toEqual(['LSW-P4-M01']);
    expect(result.partial).toBe(true);
    expect(result.note).toBe('Some Events could not be read.');
  });

  it('asks for 20 when the model names no limit', async () => {
    const getUpcoming = vi.fn().mockResolvedValue({ items: [], partial: false });
    await myUpcoming(caller, { meEvents: { getUpcoming } } as never);
    expect(getUpcoming).toHaveBeenCalledWith({ userId: 'user-1', staff: null }, 20);
  });
});
