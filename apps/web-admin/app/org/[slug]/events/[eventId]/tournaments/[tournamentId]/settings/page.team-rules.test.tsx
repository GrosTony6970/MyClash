import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as ApiClient from '@myclash/api-client';
import { type } from '../../../archived-page.fixtures';
import { button } from './page.fixtures';
import { control, openTab, TOURNAMENT, type OpenedTab } from './page.rules.fixtures';

/**
 * The settings page of a team Tournament (slice 7a T9; Calls 21, 22, 35): a "Team rules" tab for a
 * team Tournament only, and one line, beside the drift banner, that names the teams a taken save
 * breaks, whichever tab saved. Marc runs a team Tournament with a cap rule; Lyon breaks it.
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

const TEAMS = '/api/v1/tournaments/t-1/teams';
const CAP = { kind: 'team_rating_total', max: 4500, unratedAs: 1200 };
const TEAM_ROW = {
  entrant_kind: 'team',
  team_default_size: 4,
  blind_line_up: false,
  entrant_count: 0,
  team_rules: [CAP],
};
const team = (name: string, verdict: string) => ({
  id: name,
  name,
  size: 4,
  members: [],
  composition: { verdict, findings: [], rulesUnreadable: false },
});

const navLabels = () =>
  [...document.body.querySelectorAll('nav button')].map((b) => b.textContent ?? '');
const heading = () => document.body.querySelector('section h2')?.textContent ?? null;
const line = () =>
  [...document.body.querySelectorAll('[role="status"]')].find((s) =>
    s.textContent?.startsWith('These teams'),
  )?.textContent ?? null;
const teamsReads = () =>
  vi.mocked(ApiClient.apiRequest).mock.calls.filter(([, path]) => path === TEAMS).length;

async function tap(label: string) {
  await act(async () => button(label).click());
  await opened.page.settle();
}

const radio = (kind: string) =>
  document.body.querySelector<HTMLInputElement>(`input[name="entrant-kind"][value="${kind}"]`)!;

/** From the first taken save on, the Tournament reads answer `stored` over the row: the save's. */
function storedAfterSave(stored: Record<string, unknown>) {
  const served = vi.mocked(ApiClient.apiRequest).getMockImplementation()!;
  vi.mocked(ApiClient.apiRequest).mockImplementation(async (base, path, init) => {
    const r = await served(base, path, init);
    const read = !init?.method || init.method === 'GET';
    if (!read || path !== TOURNAMENT || opened.saved.length === 0 || !r.ok) return r;
    return { ...r, data: { ...(r.data as Record<string, unknown>), ...stored } } as typeof r;
  });
}

describe('the "Team rules" tab is listed for a team Tournament only', () => {
  it('an individual Tournament lists no Team rules tab, and #team-rules opens Tournament', async () => {
    opened = await openTab('team-rules');
    expect(navLabels()).not.toContain('Team rules');
    expect(heading()).toBe('Tournament');
  });

  it('a team Tournament lists it, and #team-rules opens it once the kind is read', async () => {
    opened = await openTab('team-rules', { row: TEAM_ROW, reads: { [TEAMS]: [] } });
    expect(navLabels()).toContain('Team rules');
    expect(heading()).toBe('Team rules');
  });

  it('the Tournament tab switches an empty individual Tournament to team: the tab is listed, no reload', async () => {
    opened = await openTab('tournament', { reads: { [TEAMS]: [] } });
    storedAfterSave({ entrant_kind: 'team' });
    expect(navLabels()).not.toContain('Team rules');
    await act(async () => radio('team').click());
    await tap('Save changes');
    expect(opened.saved).toEqual([expect.objectContaining({ entrantKind: 'team' })]);
    expect(navLabels()).toContain('Team rules');
  });

  it('the Tournament tab switches an empty team Tournament to individual: the tab goes, no reload', async () => {
    opened = await openTab('tournament', { row: { ...TEAM_ROW, team_rules: [] } });
    storedAfterSave({ entrant_kind: 'individual' });
    expect(navLabels()).toContain('Team rules');
    await act(async () => radio('individual').click());
    await tap('Save changes');
    expect(opened.saved).toEqual([expect.objectContaining({ entrantKind: 'individual' })]);
    expect(navLabels()).not.toContain('Team rules');
  });

  // A co-organiser made the Tournament individual in another browser tab; Marc, still on Team
  // rules, clears the list, which an individual Tournament takes. His page follows the kind.
  it('a taken Team rules save on a Tournament turned individual: the Tournament tab opens, the tab goes', async () => {
    opened = await openTab('team-rules', { row: TEAM_ROW, reads: { [TEAMS]: [] } });
    storedAfterSave({ entrant_kind: 'individual' });
    const cap = document.body.querySelector<HTMLElement>(
      '[data-rule="team_rating_total"] [role="switch"]',
    )!;
    await act(async () => cap.click());
    await tap('Save changes');
    expect(opened.saved).toEqual([{ teamRules: [] }]);
    expect(navLabels()).not.toContain('Team rules');
    expect(heading()).toBe('Tournament');
  });

  it('leaving the tab with an edit asks first', async () => {
    opened = await openTab('team-rules', { row: TEAM_ROW, reads: { [TEAMS]: [] } });
    const cap = document.body.querySelector<HTMLInputElement>(
      '[data-rule="team_rating_total"] input',
    )!;
    act(() => type(cap, '4600'));
    await tap('Tournament');
    expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain(
      'Leave without saving?',
    );
  });
});

describe('the header read again after a save', () => {
  // The first read of the Tournament never landed (a slow or failed network); a save is taken
  // later. The read after the save still names the page.
  it('names the page when the first read gave no name', async () => {
    opened = await openTab('match-rules', { read: 'failed' });
    expect(document.body.querySelector('h1')?.textContent).toBe('Tournament settings');
    opened.heal();
    await tap('Retry');
    act(() => type(control('Pool match time'), '120'));
    await tap('Save changes');
    expect(opened.saved).toHaveLength(1);
    expect(document.body.querySelector('h1')?.textContent).toBe('Longsword');
  });
});

describe('Calls 22 and 35: the teams a taken save breaks, named once, whichever tab saved', () => {
  it('nothing is read before a save', async () => {
    opened = await openTab('tournament', { row: TEAM_ROW, reads: { [TEAMS]: [] } });
    expect(teamsReads()).toBe(0);
    expect(line()).toBeNull();
  });

  it('a Tournament tab save that removes the weapon: the Teams list read again, Lyon named', async () => {
    // With no weapon, Lyon's cap finding is "missing data" (Call 4): the list says so.
    const reads = { [TEAMS]: [team('Lyon', 'missing'), team('Paris', 'meets')] };
    opened = await openTab('tournament', { row: TEAM_ROW, reads });
    const weapon = [...document.body.querySelectorAll<HTMLSelectElement>('section select')][0]!;
    await act(async () => type(weapon, ''));
    await tap('Save changes');
    expect(opened.saved).toEqual([expect.objectContaining({ weapon: null })]);
    expect(line()).toBe('These teams now break a rule or miss data: Lyon.');
  });

  it('a Match format save of a series of 4 duels: the same read, Paris named', async () => {
    const reads = { [TEAMS]: [team('Lyon', 'accepted'), team('Paris', 'breaks')] };
    opened = await openTab('match-rules', { row: TEAM_ROW, reads });
    // The "Series of duels" team bout card.
    const duels = [...document.body.querySelectorAll('label')].find((l) =>
      l.textContent?.startsWith('Series of duels'),
    )!;
    await act(async () => duels.querySelector('input')!.click());
    await tap('Save changes');
    expect(JSON.stringify(opened.saved)).toContain('"teamDuels":{"pool":{"count":4');
    expect(line()).toBe('These teams now break a rule or miss data: Paris.');
  });

  it('a Team rules save: the same line (Call 22)', async () => {
    const reads = { [TEAMS]: [team('Lyon', 'breaks')] };
    opened = await openTab('team-rules', { row: TEAM_ROW, reads });
    await tap('Save changes');
    expect(opened.saved).toEqual([{ teamRules: [CAP] }]);
    expect(line()).toBe('These teams now break a rule or miss data: Lyon.');
  });
});
