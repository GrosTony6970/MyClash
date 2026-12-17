import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import {
  ARMOURY,
  CALL,
  CALLS,
  CALL_VIEW,
  READS,
  VIEW,
  VIEW_WITH_CALL,
  body,
  closePage,
  open,
  press,
  sent,
  testIdText,
  text,
  tournamentsRead,
  type Answer,
} from './armoury-page.fixtures';

/**
 * Step 1 of an Armoury call (spec "An Armoury call"): the picker ticks the first bout of each Pool,
 * counts the Fighters against the rack, and starts the call over the ticked bouts.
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

const started = (method: string, path: string): Answer =>
  (path === CALLS ? { ok: true, data: { callId: 'c1' } } : { ok: true, data: {} }) as Answer;

const ticked = () =>
  [...body().querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].map(
    (box) => box.checked,
  );

describe('the call picker', () => {
  it('ticks the first bout of each Pool, and counts 3 bouts, 18 Fighters, 13 weapons', async () => {
    await open();
    expect(text()).toContain('LSW-M1 · Lyon A – Dijon B');
    expect(ticked()).toEqual([true, false, true, false, true, false]);
    expect(testIdText('picker-count')).toBe('3 bouts, 18 Fighters, 13 weapons on the rack');
    expect(testIdText('picker-short')).toBe('18 Fighters, 13 weapons: 5 will have none.');
  });

  it('French: the count and the warning in French', async () => {
    await open(READS, undefined, 'fr');
    expect(testIdText('picker-count')).toBe('3 combats, 18 combattants, 13 armes au râtelier');
    expect(testIdText('picker-short')).toBe("18 combattants, 13 armes : 5 n'en auront pas.");
  });

  it('enough weapons: no warning', async () => {
    const stock = [{ name: 'Longsword', count: 18 }];
    await open({
      ...READS,
      [`/api/v1/events/ev1/tournaments`]: tournamentsRead(stock),
      [ARMOURY]: { ...VIEW, stock },
    });
    expect(testIdText('picker-short')).toBeNull();
  });

  it('"Start the call" sends the ticked bouts, then shows the call', async () => {
    await open({ ...READS, [CALL]: CALL_VIEW }, started);
    await press('Start the call');
    expect(sent).toEqual([{ method: 'POST', path: CALLS, body: { matchIds: ['m1', 'm3', 'm5'] } }]);
    expect(text()).toContain('Roll for everyone');
  });

  it('a bout in another call says "has weapons", and starting with it asks, then sends replace', async () => {
    await open({ ...READS, [ARMOURY]: VIEW_WITH_CALL, [CALL]: CALL_VIEW }, started);
    await press('New call');
    // m1 is in call c1: the picker ticks m3, m5 and m2 (Pool 1's next bout).
    expect(ticked()).toEqual([false, true, true, false, true, false]);
    expect(text()).toContain('has weapons');
    const box = body().querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[0]!;
    await act(async () => box.click());
    await press('Start the call');
    expect(sent).toEqual([]);
    const dialog = body().querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Take these bouts from their call?');
    await press('Start the call', dialog);
    expect(sent).toEqual([
      {
        method: 'POST',
        path: CALLS,
        body: { matchIds: ['m1', 'm2', 'm3', 'm5'], replace: true },
      },
    ]);
  });

  it('a refused start is said in words', async () => {
    await open(READS, () => refused409());
    await press('Start the call');
    expect(text()).toContain('One team is in two bouts of the call. Keep one of them.');
    expect(text()).not.toContain('An English reason');
  });
});

const refused409 = (): Answer =>
  ({
    ok: false,
    kind: 'http',
    status: 409,
    detail: 'An English reason the screen must not show.',
    code: 'armoury_team_twice',
    details: null,
    validationErrors: null,
  }) as Answer;

describe('a Tournament with no Armoury', () => {
  it('says so and links to its Team rules tab; no Armoury read', async () => {
    await open({ ...READS, [`/api/v1/events/ev1/tournaments`]: tournamentsRead(null) });
    expect(text()).toContain('This tournament has no Armoury.');
    const link = body().querySelector('a[href$="#team-rules"]');
    expect(link?.getAttribute('href')).toBe(
      '/org/club/events/ev1/tournaments/tt-1/settings#team-rules',
    );
    const { apiRequest } = await import('@myclash/api-client');
    const paths = vi.mocked(apiRequest).mock.calls.map(([, path]) => path);
    expect(paths).not.toContain(ARMOURY);
  });
});
