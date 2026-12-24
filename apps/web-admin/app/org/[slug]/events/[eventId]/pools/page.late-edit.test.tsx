import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';

/**
 * A seat or a Pool's name changed on the Longsword, answered after Marie opened the Sabre (ruling 1089):
 * the Sabre stays as it is, and what is said names the Longsword.
 */
const ADDRESS = await vi.hoisted(async () => (await import('./page.pool-rounds.address')).ADDRESS);
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1' }),
  useRouter: () => ({
    replace: (href: string) => ADDRESS.replaced.push(href),
    push: () => undefined,
  }),
  useSearchParams: () => new URLSearchParams(ADDRESS.query),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => undefined }));
vi.mock('@/components/organizer-event-context', () => ({
  useOrganizerSelectedEvent: () => ({
    events: [{ id: 'ev1', status: 'running', timezone: 'Europe/Paris' }],
  }),
}));
vi.mock('./_tabs/MatchesTab', () => ({ MatchesTab: () => null }));
vi.mock('./_tabs/StandingsTab', () => ({ StandingsTab: () => null }));
vi.mock('./_tabs/RefereesTab', () => ({ RefereesTab: () => null }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

import { button, failed, openPage, press, round2, said } from './page.pool-rounds.fixtures';
import { serveTwo, shown, waiting } from './page.late-answer.fixtures';

const DRAWN = round2({ state: 'drawn', repeatedBouts: 0 });

describe('a seat changed, answered after she opened the Sabre', () => {
  it('a locked Pool of the Longsword puts no banner over the Sabre', async () => {
    serveTwo();
    await openPage();
    await press(button('×'));
    await press(button('Sabre'));
    const before = document.body.querySelector('main')!.textContent;

    await waiting[0]!.answer(failed('pool_locked'));

    expect(document.body.querySelector('main')!.textContent).toBe(before);
    expect(said()).toContain('Longsword · Round 1: An English sentence.');
  });

  it('a reserve who took a seat is said with its round', async () => {
    const reserve = { reserve: { entrantId: 'side-Cleo', name: 'Cleo', place: 3 }, why: 'ok' };
    serveTwo({ round2: DRAWN, reserve });
    await openPage('round=2');
    await press(button('Replace'));
    await press(
      [...document.body.querySelectorAll('[role="dialog"] button')].find(
        (each) => each.textContent === 'Replace',
      )!,
    );
    await press(button('Sabre'));
    const before = shown();

    await waiting[0]!.answer();

    expect(shown()).toEqual(before);
    expect(said()).toContain('Longsword · Round 2: Cleo takes the seat.');
  });
});

describe('a Pool renamed, answered while another is renamed', () => {
  const typing = () => document.body.querySelector<HTMLInputElement>('main input[maxlength="100"]');

  /** "Pool 1" of the Longsword saved and not answered; "Sabre Pool 1" typed. */
  async function renameTwo() {
    serveTwo();
    await openPage();
    await press(button('Pool 1'));
    await press(button('Save'));
    await press(button('Sabre'));
    await press(button('Sabre Pool 1'));
    expect(typing()?.value).toBe('Sabre Pool 1');
  }

  it('saved: the other name stays open', async () => {
    await renameTwo();

    await waiting[0]!.answer();

    expect(typing()?.value).toBe('Sabre Pool 1');
  });

  it('refused: the other name stays open, and the refusal names the Longsword', async () => {
    await renameTwo();
    const before = shown();

    await waiting[0]!.answer(failed('pool_locked'));

    expect(typing()?.value).toBe('Sabre Pool 1');
    expect(shown()).toEqual(before);
    expect(said()).toContain('Longsword · Round 1: An English sentence.');
  });
});
