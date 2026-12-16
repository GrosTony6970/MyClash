import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as ApiClient from '@myclash/api-client';
import { openEventPage, type OpenedPage } from '../../../archived-page.fixtures';
import { TOURNAMENT_ID, TOURNAMENT_READS, TOURNAMENT_ROW } from './page.fixtures';
import { openTab, type OpenedTab } from './page.rules.fixtures';
import TournamentSettingsPage from './page';

/**
 * S4, ruling 77: Marie's Sabre Open has ended. Its Format tab says so before anything else, in her
 * language, and offers no Save: "This tournament has ended. Set it back to running first." When
 * the last bout ends it while the tab is open, her Save is refused (409 `tournament_completed`):
 * the tab says the same sentence and its Save goes.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1', tournamentId: 't-1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/org/events/ev1/tournaments/t-1/settings',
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

const TOURNAMENT = `/api/v1/tournaments/${TOURNAMENT_ID}`;
const ENDED_EN = 'This tournament has ended. Set it back to running first.';
const ENDED_FR = "Ce tournoi est terminé. Remettez-le en cours d'abord.";

const statusLines = () =>
  [...document.body.querySelectorAll('[role="status"]')].map((node) => node.textContent);
const buttons = () => [...document.body.querySelectorAll('button')].map((b) => b.textContent);

describe('the Format tab of an ended Tournament (ruling 77)', () => {
  let page: OpenedPage;
  afterEach(() => page.unmount());

  it.each([
    ['en', ENDED_EN, 'Save changes'],
    ['fr', ENDED_FR, 'Enregistrer les modifications'],
  ] as const)(
    '%s: says it has ended, up front, and offers no Save',
    async (locale, ended, save) => {
      window.history.replaceState(null, '', '/#format');
      page = await openEventPage(
        <TournamentSettingsPage />,
        {
          ...TOURNAMENT_READS,
          [TOURNAMENT]: { ...TOURNAMENT_ROW, status: 'completed', phase_types: [] },
          [`${TOURNAMENT}/pool-rounds`]: [],
        },
        {},
        { locale },
      );

      expect(statusLines()).toContain(ended);
      expect(buttons()).not.toContain(save);
    },
  );
});

describe('the Tournament ends while the tab is open', () => {
  let opened: OpenedTab;
  afterEach(() => opened.page.unmount());

  it('a Save refused 409 tournament_completed says the sentence, and the Save goes', async () => {
    opened = await openTab('format', {
      row: { phase_types: [] },
      reads: { [`${TOURNAMENT}/pool-rounds`]: [] },
    });
    expect(statusLines()).not.toContain(ENDED_EN);
    const served = vi.mocked(ApiClient.apiRequest).getMockImplementation()!;
    vi.mocked(ApiClient.apiRequest).mockImplementation(async (base, path, init) =>
      init?.method === 'PATCH'
        ? ({
            ok: false,
            kind: 'http',
            status: 409,
            code: 'tournament_completed',
            message: ENDED_EN,
            validationErrors: null,
          } as never)
        : served(base, path, init),
    );

    const pools = [...document.body.querySelectorAll('label')].find((label) =>
      label.textContent?.startsWith('Pools only'),
    )!;
    await act(async () => pools.querySelector('input')!.click());
    const save = [...document.body.querySelectorAll('button')].find(
      (b) => b.textContent === 'Save changes',
    )!;
    await act(async () => save.click());
    await opened.page.settle();

    expect(statusLines()).toContain(ENDED_EN);
    expect(buttons()).not.toContain('Save changes');
  });
});
