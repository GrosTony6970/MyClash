import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { ARCHIVED_EVENT, EVENTS_READ, EVENT_ID } from '../archived-page.fixtures';
import {
  ARMOURY,
  CALL,
  CALL2,
  CALL2_VIEW,
  CALL_VIEW,
  READS,
  VIEW_TWO_CALLS,
  buttons,
  closePage,
  open,
  press,
  refused,
  rows,
  settle,
  type Answer,
} from './armoury-page.fixtures';

/**
 * A Tournament with two calls (a closed call still shows and is corrected, spec "An Armoury
 * call"). Call 2 (c2, every Fighter holding a Sabre) shows first; Call 1 (c1) holds no weapon.
 * An answer for one call never stands on the other's board.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/club/events/ev1/armoury',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

afterEach(closePage);

const TWO = { ...READS, [ARMOURY]: VIEW_TWO_CALLS, [CALL]: CALL_VIEW, [CALL2]: CALL2_VIEW };
const weapons = () => rows().map((cells) => cells[5]);

describe('two calls', () => {
  it('Call 2 shows first; Call 1 shows when picked, and Call 2 again when picked back', async () => {
    await open(TWO);
    expect(weapons()).toEqual(Array(6).fill('Sabre'));
    await press('Call 1');
    expect(weapons()).toEqual(Array(6).fill(''));
    await press('Call 2');
    expect(weapons()).toEqual(Array(6).fill('Sabre'));
  });

  it('Call 2 answered "moved" after Call 1 is shown: its read again leaves Call 1’s board', async () => {
    let release: (answer: Answer) => void = () => undefined;
    const held = new Promise<Answer>((resolve) => (release = resolve));
    await open(TWO, () => held as never);
    await press('Roll again', document.querySelector<HTMLElement>('[data-testid="call-row"]')!);
    await press('Call 1');
    // The 409 reads Call 2 again: that answer is Call 2's, and Call 1 stays on screen.
    await act(async () => release(refused(409, 'armoury_call_moved')));
    await settle();
    expect(rows()).toHaveLength(6);
    expect(weapons()).toEqual(Array(6).fill(''));
  });

  it('a press of Call 2 waiting to resend is dropped once Call 1 is shown', async () => {
    await open(TWO, () => refused(503, null));
    await press('Roll again', document.querySelector<HTMLElement>('[data-testid="call-row"]')!);
    expect(buttons().some((b) => b.textContent === 'Try again')).toBe(true);
    await press('Call 1');
    expect(buttons().some((b) => b.textContent === 'Try again')).toBe(false);
  });

  it('a read-only Event still opens Call 1', async () => {
    await open({
      ...TWO,
      [`/api/v1/events/${EVENT_ID}`]: ARCHIVED_EVENT,
      [EVENTS_READ]: [ARCHIVED_EVENT],
    });
    await press('Call 1');
    expect(weapons()).toEqual(Array(6).fill(''));
  });
});
