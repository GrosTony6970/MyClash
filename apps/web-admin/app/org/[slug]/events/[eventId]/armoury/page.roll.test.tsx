import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import type { ArmouryCallView } from '@myclash/types/armoury';
import { ARCHIVED_EVENT, EVENTS_READ, EVENT_ID } from '../archived-page.fixtures';
import {
  ARMOURY,
  CALL,
  CALL_VIEW,
  READS,
  VIEW_WITH_CALL,
  body,
  buttons,
  closePage,
  open,
  press,
  refused,
  sent,
  type Answer,
} from './armoury-page.fixtures';

/**
 * "Fighter by Fighter" on the page (armoury plan, Task 4.1): the button beside "Roll for
 * everyone", the press it sends with the step the page saw, and the page's notices read again
 * over the full screen. Call c1 holds bout m1: Lyon A (Anna 1, Ben 2, number 3 empty) against
 * Dijon B. The screen itself is tested in `_components/FighterRoll.test.tsx`.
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

beforeEach(() => {
  // jsdom has no `matchMedia`; the dice reads it. Reduced: the faces show at once.
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
});
afterEach(() => {
  closePage();
  vi.unstubAllGlobals();
});

const withCall = (call: ArmouryCallView) => ({ ...READS, [ARMOURY]: VIEW_WITH_CALL, [CALL]: call });
const dialog = () => body().querySelector<HTMLElement>('[role="dialog"]');

describe('"Fighter by Fighter" on the page', () => {
  it('opens on Anna, the first by order; "Roll" sends her initiative with the step the page saw', async () => {
    await open(
      withCall({ ...CALL_VIEW, seen: 3 }),
      () => ({ ok: true, data: CALL_VIEW }) as Answer,
    );
    await press('Fighter by Fighter');
    expect(dialog()?.querySelector('[data-testid="roll-fighter"]')?.textContent).toBe('Anna (1)');
    await press('Roll', dialog()!);
    expect(sent).toEqual([
      {
        method: 'POST',
        path: `${CALL}/rolls`,
        body: {
          clientUuid: expect.any(String),
          seen: 3,
          action: { kind: 'initiative', seats: [{ matchId: 'm1', teamId: 'team-1', number: 1 }] },
        },
      },
    ]);
  });

  it('a refusal shows its sentence over the full screen', async () => {
    await open(withCall(CALL_VIEW), () => refused(409, 'armoury_rack_empty'));
    await press('Fighter by Fighter');
    await press('Roll', dialog()!);
    expect(dialog()?.textContent).toContain('The rack is empty: this Fighter gets no weapon.');
  });

  it('a read-only Event: the button sits in the disabled controls', async () => {
    await open({
      ...withCall(CALL_VIEW),
      [`/api/v1/events/${EVENT_ID}`]: ARCHIVED_EVENT,
      [EVENTS_READ]: [ARCHIVED_EVENT],
    });
    const fieldset = body().querySelector('fieldset')!;
    expect(fieldset.disabled).toBe(true);
    expect(buttons(fieldset).some((b) => b.textContent === 'Fighter by Fighter')).toBe(true);
  });
});
