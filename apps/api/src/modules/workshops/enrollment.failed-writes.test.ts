/**
 * What a failed database call does to a booking (review of 2026-12-25).
 *
 * An instructor refuses Tom. The write failed, and nobody looked at its answer: the screen said
 * "refused", Tom kept his seat, and the next person on the waitlist was promoted into it.
 *
 * The other half: a write that landed stays, whatever fails beside it. An instructor accepts Lea from
 * the waitlist; the waitlist cannot be numbered again; Lea is told of her seat all the same.
 */
import { describe, expect, it, vi } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { EnrollmentService } from './enrollment.service';

const FAILED = { data: null, error: { code: '57014', message: 'statement timeout' } };
const SESSION = 's-1';

function over(bookings: object[]) {
  const supabase = mockSupabase({
    workshop_enrollments: bookings as never,
    workshop_sessions: { data: { id: SESSION, status: 'scheduled' }, error: null },
  });
  const waitlistPromoted = vi.fn().mockResolvedValue(undefined);
  const scheduleWorkshopSessionStarting = vi.fn().mockResolvedValue(undefined);
  const service = new EnrollmentService(
    supabase as never,
    { waitlistPromoted } as never,
    { scheduleWorkshopSessionStarting } as never,
  );
  return { service, waitlistPromoted, scheduleWorkshopSessionStarting };
}

describe('refusing a booking', () => {
  it('fails when the refusal was not saved, and gives the seat to nobody', async () => {
    const { service, waitlistPromoted, scheduleWorkshopSessionStarting } = over([
      { data: { id: 'e-1', status: 'confirmed' }, error: null },
      FAILED,
    ]);
    await expect(service.refuse(SESSION, 'tom')).rejects.toThrow(
      'the write of workshop_enrollments',
    );
    expect(waitlistPromoted).not.toHaveBeenCalled();
    expect(scheduleWorkshopSessionStarting).not.toHaveBeenCalled();
  });

  it('fails when the booking was not read, never answers "done"', async () => {
    const { service } = over([FAILED]);
    await expect(service.refuse(SESSION, 'tom')).rejects.toThrow(
      'the read of workshop_enrollments',
    );
  });
});

describe('accepting a booking from the waitlist', () => {
  // The seat is saved: an error here made the instructor tap again, and that tap told nobody.
  it('answers "done" when only the message to the person failed', async () => {
    const { service, waitlistPromoted } = over([
      { data: { id: 'e-1', status: 'waitlisted' }, error: null },
      { data: null, error: null },
      { data: [], error: null },
    ]);
    waitlistPromoted.mockRejectedValue(new Error('the read of persons'));
    await expect(service.accept(SESSION, 'lea')).resolves.toBeUndefined();
    expect(waitlistPromoted).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['read', [FAILED]],
    ['written', [{ data: [{ id: 'e-2' }], error: null }, FAILED]],
  ])('tells the person when the order of the others was not %s', async (_what, order) => {
    const { service, waitlistPromoted } = over([
      { data: { id: 'e-1', status: 'waitlisted' }, error: null },
      { data: null, error: null },
      ...order,
    ]);
    await service.accept(SESSION, 'lea');
    expect(waitlistPromoted).toHaveBeenCalledWith(SESSION, 'lea');
  });
});
