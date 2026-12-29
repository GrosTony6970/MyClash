import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { EventHeader } from './EventHeader';

/** "Live now" stops when the last day is over, a day before the Event completes by itself (UX U10). */
const EVENT = {
  ...{ name: 'Open', status: 'running', startDate: '2026-07-11', endDate: '2026-07-12' },
  timezone: 'Europe/Paris',
} as unknown as Parameters<typeof EventHeader>[0]['event'];
const at = (now: string) => {
  vi.useFakeTimers({ now: new Date(now) });
  return renderToStaticMarkup(<EventHeader event={EVENT} locale="en" eventSlug="open" />);
};
afterEach(() => vi.useRealTimers());

describe('the header of a running Event', () => {
  it('says "Live now" to the last bout of its last night, and not the morning after', () => {
    expect(at('2026-07-12T21:30:00Z')).toContain('Live now');
    expect(at('2026-07-13T03:59:00Z')).toContain('Live now');
    expect(at('2026-07-13T04:00:00Z')).not.toContain('Live now');
  });
});
