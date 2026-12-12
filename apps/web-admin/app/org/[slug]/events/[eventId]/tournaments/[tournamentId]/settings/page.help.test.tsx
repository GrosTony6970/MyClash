import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { type } from '../../../archived-page.fixtures';
import { control, openTab, type OpenedTab } from './page.rules.fixtures';

/**
 * Each field whose name does not say what it does has a help line (wizard plan, C10), beside the
 * field and out of its name: a screen reader hears "Weapon", not the sentence after it.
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
const text = () => document.body.textContent ?? '';
const TEAM = { entrant_kind: 'team', team_default_size: 3 };

describe('the help lines of the settings', () => {
  it('of the Tournament tab', async () => {
    opened = await openTab('tournament');
    expect(text()).toContain("The end of this tournament's public address");
    expect(text()).toContain('Ratings are read for this weapon.');
    expect(text()).toContain('the next can only join the waitlist.');
    expect(text()).toContain('0: no waitlist.');
    const label = control('Weapon').closest('label');
    expect(label?.textContent).not.toContain('Ratings are read');
  });

  it('of the Tournament tab of a team: its seats and its cap, never the waitlist', async () => {
    opened = await openTab('tournament', { row: TEAM });
    expect(text()).toContain('The seats a new team starts with.');
    expect(text()).toContain('Once this many teams are in, no other can be added.');
    expect(text()).not.toContain('waitlist');
  });

  it('of Match rules: the ruleset, the unit, the rounds and the venues', async () => {
    opened = await openTab('match-rules');
    expect(text()).toContain('A pick applies when you press "Change ruleset".');
    expect(text()).toContain('Venues: each exchange won counts one.');
    expect(text()).toContain('The first to win more than half of the rounds wins the bout.');
    await act(async () => type(control('Score by'), 'venues'));
    expect(text()).toContain('A round ends after this many won venues, whoever wins them.');
  });

  it('of the Scoring pad', async () => {
    opened = await openTab('scoring-pad');
    expect(text()).toContain('The color of each side on the pad');
    expect(text()).toContain('A hit with no afterblow');
  });

  it('of the Ruleset values', async () => {
    opened = await openTab('ruleset-values');
    expect(text()).toContain('The points each pool win adds to a fighter');
    expect(text()).toContain("The pad's buttons keep their own points");
  });
});
