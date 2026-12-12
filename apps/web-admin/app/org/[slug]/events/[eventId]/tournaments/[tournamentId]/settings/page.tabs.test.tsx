import { type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { openTab, type OpenedTab } from './page.rules.fixtures';

/**
 * The settings tabs are cut as the creation wizard is (wizard plan, decisions 17 and 17b):
 * Tournament, Format, Match rules first, then what the wizard leaves to the settings. A team
 * Tournament has its Team rules after Match rules. A link names a tab by its new key: `#format`
 * opens the venues of each phase, `#scoring-pad` the pad's buttons.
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

let opened: OpenedTab;
afterEach(() => opened.page.unmount());

const tabNames = () =>
  [...document.body.querySelectorAll('nav button')].map((button) => button.textContent);
const heading = () => document.body.querySelector('section h2')?.textContent;
const SHARED = ['Tournament', 'Format', 'Match rules'];
const SETTINGS_ONLY = ['Scoring pad', 'Ruleset values', 'Auto-lock', 'Recap'];

describe('the settings tabs', () => {
  it('of an individual Tournament: the wizard’s three, then the rest', async () => {
    opened = await openTab('tournament');
    expect(tabNames()).toEqual([...SHARED, ...SETTINGS_ONLY]);
  });

  it('of a team Tournament: Team rules after Match rules', async () => {
    opened = await openTab('tournament', { row: { entrant_kind: 'team' } });
    expect(tabNames()).toEqual([...SHARED, 'Team rules', ...SETTINGS_ONLY]);
  });

  it.each([
    ['tournament', 'Tournament'],
    ['format', 'Format'],
    ['match-rules', 'Match rules'],
    ['scoring-pad', 'Scoring pad'],
    ['ruleset-values', 'Ruleset values'],
  ])('opens #%s on the tab of that name', async (tab, name) => {
    opened = await openTab(tab);
    expect(heading()).toBe(name);
  });

  it('opens #format on the venues of each phase', async () => {
    opened = await openTab('format');
    expect(document.body.textContent).toContain('Move pool matches now');
  });
});
