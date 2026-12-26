// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DashboardToday } from './DashboardToday';
import { useUpcoming } from './hooks';

/**
 * Anna fights at Events A and B, and Event B's read fails (ruling 1143): "Next up" shows Event A's
 * bout and one line that some Events are missing. A wholly failed read is said, with Try again.
 */
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@myclash/next-i18n/client', () => ({
  useI18n: () => ({ locale: 'en', t: (key: string) => key }),
}));
vi.mock('./hooks', () => ({
  useMyEvents: () => ({ events: [], loading: false, error: false, retry: () => {} }),
  useUpcoming: vi.fn(),
}));

const upcoming = vi.mocked(useUpcoming);
const retry = vi.fn();

const BOUT = {
  kind: 'fight' as const,
  eventId: 'ev-a',
  eventSlug: 'event-a',
  eventName: 'Event A',
  eventTimezone: 'Europe/Paris',
  scheduledAt: '2027-04-10T09:00:00Z',
  matchId: 'm-1',
  roundCode: 'LSW-P1-M01',
  tournamentName: 'Longsword',
  poolName: 'Pool 1',
  liceName: 'Piste 1',
  opponentName: 'Jeanne',
  teamName: null,
  isRed: true,
  role: null,
};

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  upcoming.mockReset();
});

const render = (answer: ReturnType<typeof useUpcoming>) => {
  upcoming.mockReturnValue(answer);
  act(() => root.render(<DashboardToday />));
  return container.textContent ?? '';
};

describe('DashboardToday "Next up"', () => {
  it("shows Event A's bout and the line that some Events could not be read", () => {
    const text = render({ items: [BOUT], partial: true, failed: false, retry });
    expect(text).toContain('Jeanne');
    expect(text).toContain('publicApp.me.hub.nextUpPartial');
  });

  it("says the date, and names a whole Pool's duty by its Pool", () => {
    const duty = {
      ...BOUT,
      kind: 'referee' as const,
      matchId: '',
      roundCode: '',
      opponentName: null,
      isRed: null,
      role: 'referee',
    };
    const other = { ...duty, poolName: 'Pool 2' };
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const text = render({ items: [BOUT, duty, other], partial: false, failed: false, retry });
    expect(text).toContain('10 Apr · Event A');
    expect(text).toContain('publicApp.me.schedule.referee · Pool 1');
    expect(text).toContain('publicApp.me.schedule.referee · Pool 2');
    // Two duties with no bout keep two keys.
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('shows the heading and the line under it even when the Events that were read hold no item', () => {
    const text = render({ items: [], partial: true, failed: false, retry });
    expect(text).toContain('publicApp.me.hub.nextUpPartial');
    const lines = [...container.querySelectorAll('p')].map((p) => p.textContent);
    expect(lines.indexOf('publicApp.me.hub.nextUp')).toBeGreaterThanOrEqual(0);
    expect(lines.indexOf('publicApp.me.hub.nextUp')).toBeLessThan(
      lines.indexOf('publicApp.me.hub.nextUpPartial'),
    );
  });

  it('shows no "Next up" when every Event was read and none holds an item', () => {
    render({ items: [], partial: false, failed: false, retry });
    const lines = [...container.querySelectorAll('p')].map((p) => p.textContent);
    expect(lines).not.toContain('publicApp.me.hub.nextUp');
  });

  it('shows no such line when every Event was read', () => {
    const text = render({ items: [BOUT], partial: false, failed: false, retry });
    expect(text).not.toContain('publicApp.me.hub.nextUpPartial');
  });

  // Slice 1c-2b: Anna fights for Lyon Blades, so the bout names her team beside its Tournament.
  it('names her team on a bout she fights as a member of one', () => {
    const team = { ...BOUT, opponentName: 'Paris Sabres', teamName: 'Lyon Blades' };
    const text = render({ items: [team], partial: false, failed: false, retry });
    expect(text).toContain('Event A · Longsword · Lyon Blades');
    expect(text).toContain('Paris Sabres');
  });

  it('says a failed read with Try again, never an empty "Next up"', () => {
    const text = render({ items: null, partial: false, failed: true, retry });
    expect(text).toContain('publicApp.mySchedule.loadFailedTitle');
    act(() => container.querySelector('button')!.click());
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
