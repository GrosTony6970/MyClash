import { type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { EVENT_ID, openEventPage, type OpenedPage } from '../archived-page.fixtures';
import TournamentsPage from './page';

/**
 * "Resume setup" on the Tournaments list follows the step the wizard recorded (decision 23).
 * An older guess read the JSON blobs instead: the seeded ones as "every step done" (no link on
 * t-1 and t-3), a draft without them as "step 2 not done" (a link on t-2, which no wizard made).
 * Each row below answers differently under the guess.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/club/events/ev1/tournaments',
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
vi.mock('./_components/AttachToLeaguePanel', () => ({ AttachToLeaguePanel: () => null }));

let page: OpenedPage;
afterEach(() => page.unmount());

/** What the server stores at create and on a scoring save, whoever made the draft. */
const SEEDED = {
  ruleset_code: 'TF_v1',
  ruleset_config: { matchFormat: { pointCap: 5 } },
  scoring_config_json: { buttons: { clean: [{ label: '+2' }] } },
  lock_config_json: { autoLockEnabled: true },
};

const READS = {
  [`/api/v1/events/${EVENT_ID}`]: { id: EVENT_ID, name: 'Open 2026', status: 'running' },
  [`/api/v1/events/${EVENT_ID}/tournaments`]: [
    { id: 't-1', slug: 'wizard', name: 'Wizard draft', status: 'draft', wizard_step: 2, ...SEEDED },
    { id: 't-2', slug: 'script', name: 'Script draft', status: 'draft', ruleset_code: 'TF_v1' },
    { id: 't-3', slug: 'early', name: 'Early draft', status: 'draft', wizard_step: 1, ...SEEDED },
  ],
};

/** Each row's name and the "Resume setup" link it shows, if any. */
function resumeLinks() {
  return [...document.body.querySelectorAll('tr')].flatMap((tr) => {
    const name = tr.querySelector('td')?.textContent;
    const link = [...tr.querySelectorAll('a')].find((a) => a.textContent === 'Resume setup');
    return name ? [[name, link?.getAttribute('href') ?? null]] : [];
  });
}

describe('"Resume setup" on the Tournaments list', () => {
  it('opens the step after the recorded one, and shows nothing on a draft with no step', async () => {
    page = await openEventPage(<TournamentsPage />, READS);
    expect(resumeLinks()).toEqual([
      ['Wizard draft', '/org/club/events/ev1/tournaments/new?id=t-1&step=3'],
      ['Script draft', null],
      ['Early draft', '/org/club/events/ev1/tournaments/new?id=t-3&step=2'],
    ]);
  });
});
