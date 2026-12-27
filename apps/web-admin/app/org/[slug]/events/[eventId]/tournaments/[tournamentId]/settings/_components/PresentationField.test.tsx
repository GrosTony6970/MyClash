import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { type } from '../../../../archived-page.fixtures';
import { button } from '../page.fixtures';
import { control, openTab, switchTo, type OpenedTab } from '../page.rules.fixtures';

/**
 * Which bouts of a Tournament the table referee can present on the big screen (ruling 1823). Marie's
 * Longsword Open ends with a bracket: she presents it from the semi-finals. A Tournament of Pools
 * alone has no final, so its tab says nothing of it (ruling 1831).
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

const LABEL = 'Present the Fighters on the big screen';
const field = () => control(LABEL) as HTMLSelectElement;
const offered = () => document.body.textContent?.includes(LABEL) ?? false;
const question = () => document.body.querySelector('[role="dialog"]');
const choose = (value: string) => act(async () => type(field(), value));
async function save() {
  await act(async () => button('Save changes').click());
  await opened.page.settle();
}

/** The stored format with this ending, the other values as a new Tournament has them. */
const ending = (last: string) => ({
  format_json: { poolRounds: 1, ranking: 'last-round', cuts: [], start: 'pools', ending: last },
});

describe('the bouts presented on the big screen', () => {
  it('shows the stored choice among four, and who presses', async () => {
    opened = await openTab('tournament', { row: { presentation_from: 'quarters' } });
    expect(field().value).toBe('quarters');
    expect([...field().options].map((o) => o.textContent)).toEqual([
      'Off',
      'Final and bronze bout',
      'From the semi-finals',
      'From the quarter-finals',
    ]);
    const help = document.getElementById(field().getAttribute('aria-describedby') ?? '');
    expect(help?.textContent).toBe(
      "The table referee presses 'Present the Fighters' on the scoring pad before the bout.",
    );
  });

  it('is saved with the tab, once, only when it changed', async () => {
    opened = await openTab('tournament', { row: { presentation_from: 'finals' } });
    await save();
    await choose('semis');
    await save();
    await save();

    expect(opened.saved).toHaveLength(3);
    expect(opened.saved[0]).not.toHaveProperty('presentationFrom');
    expect(opened.saved[1]).toHaveProperty('presentationFrom', 'semis');
    // Saved: the same choice is not sent again, or it would take back a choice made elsewhere since.
    expect(opened.saved[2]).not.toHaveProperty('presentationFrom');
  });

  it('counts as an unsaved change, until it is saved', async () => {
    opened = await openTab('tournament', { row: { presentation_from: 'finals' } });
    await choose('off');
    await act(async () => button('Auto-lock').click());
    await opened.page.settle();
    expect(question()?.textContent).toContain('Leave without saving?');
    await act(async () => button('Stay').click());

    await save();
    await switchTo(opened.page, 'locks');
    expect(question()).toBeNull();
  });

  it.each([
    ['single_elim', true],
    ['double_elim', true],
    ['none', false],
  ])('a format that ends with %s: offered %s', async (last, shown) => {
    opened = await openTab('tournament', { row: { presentation_from: 'finals', ...ending(last) } });
    expect(offered()).toBe(shown);
    await save();
    expect(opened.saved[0]).not.toHaveProperty('presentationFrom');
  });

  it('is closed with the saves of an archived Event or a reader below admin', async () => {
    opened = await openTab('tournament', {
      row: { presentation_from: 'finals', viewer_may_edit: false },
    });
    expect(field().disabled).toBe(true);
  });
});
