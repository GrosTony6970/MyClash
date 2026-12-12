import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { openArchivedPage, type, type OpenedPage } from '../../archived-page.fixtures';
import {
  TOURNAMENT_READS,
  button,
  isClosed,
  PINNED,
  press,
} from '../[tournamentId]/settings/page.fixtures';
import NewTournamentPage from './page';

/**
 * The Tournament wizard of an archived Event (ruling 377). The server refuses a
 * new Tournament there, and every save of a draft one. So each step still shows
 * what was set, and what saves it is closed: the button of each step, and the
 * ruleset of the last one, which applies at once. "Cancel" is the way out.
 */
const NAVIGATION = vi.hoisted(() => ({ search: new URLSearchParams(), left: [] as string[] }));
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: (to: string) => NAVIGATION.left.push(to) }),
  usePathname: () => '/org/org/events/ev1/tournaments/new',
  useSearchParams: () => NAVIGATION.search,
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

/** Opens the wizard as the list's "Resume setup" link does, or new with no `search`. */
function openWizard(search = ''): Promise<OpenedPage> {
  NAVIGATION.search = new URLSearchParams(search);
  NAVIGATION.left = [];
  return openArchivedPage(<NewTournamentPage />, TOURNAMENT_READS);
}

let page: OpenedPage;
afterEach(() => page.unmount());

describe('the Tournament wizard of an archived Event', () => {
  it('creates no Tournament', async () => {
    page = await openWizard();

    const name = document.body.querySelector<HTMLInputElement>('[data-testid="tournament-name"]');
    await act(async () => type(name!, 'Sabre'));
    expect.soft(isClosed(button('Next'))).toBe(true);
    await press(page, ['Next']);
    await page.pressEverything();

    expect(page.writes()).toEqual([]);
  });

  it.each([
    [1, 'Next'],
    [2, 'Next'],
    [3, 'Finish'],
  ])('saves nothing from step %i of a resumed draft, and says why', async (step, label) => {
    page = await openWizard(`id=t-1&step=${step}`);

    expect(isClosed(button(label))).toBe(true);
    expect(button(label).title).toBe('This event is archived and read-only.');
    await press(page, [label]);
    await page.pressEverything();

    expect(page.writes()).toEqual([]);
  });

  it('closes the ruleset of the last step: a pick is a save at once', async () => {
    page = await openWizard('id=t-1&step=3');
    const ruleset = [...document.body.querySelectorAll('select')].find((s) => s.value === PINNED);
    expect(isClosed(ruleset!)).toBe(true);
  });

  it('leaves by "Cancel"', async () => {
    page = await openWizard('id=t-1&step=3');
    await act(async () => button('Cancel').click());
    expect(NAVIGATION.left).toEqual(['/org/org/events/ev1/tournaments']);
    expect(page.writes()).toEqual([]);
  });
});
