import { act, useState, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as ApiClient from '@myclash/api-client';
import { FAILED_READ, openEventPage, type OpenedPage } from '../../../../archived-page.fixtures';
import { TeamsNowBreaking } from './TeamsNowBreaking';

/**
 * The line that names the teams a settings save breaks (slice 7a T9, Calls 22, 35). Each taken save
 * bumps `savedAt`; the line reads the Tournament, then the Teams list. Marc's teams: Lyon breaks
 * the cap, Paris is accepted, Nantes meets the rules.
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

const TOURNAMENT = '/api/v1/tournaments/t-1';
const TEAMS = `${TOURNAMENT}/teams`;
const CAP = { kind: 'team_rating_total', max: 4500, unratedAs: 1200 };

const team = (name: string, verdict: string) => ({
  name,
  composition: { verdict, findings: [], rulesUnreadable: false },
});
const MARC_TEAMS = [team('Lyon', 'breaks'), team('Paris', 'accepted'), team('Nantes', 'meets')];

/** The page's saves, as a button: each press is one more taken save. `kind`: the header's. */
function Saves({ kind }: { kind: string | null }) {
  const [savedAt, setSavedAt] = useState(0);
  return (
    <>
      <button type="button" data-testid="saved" onClick={() => setSavedAt((n) => n + 1)} />
      <TeamsNowBreaking tournamentId="t-1" savedAt={savedAt} kind={kind} />
    </>
  );
}

let page: OpenedPage;
afterEach(() => page.unmount());

async function open(reads: Record<string, unknown>, kind: string | null = 'team') {
  page = await openEventPage(<Saves kind={kind} />, reads);
}
async function saveOnce() {
  await act(async () => document.body.querySelector<HTMLButtonElement>('button')!.click());
  await page.settle();
}
const line = () => document.body.querySelector('[role="status"]')?.textContent ?? null;
const readsOf = (path: string) =>
  vi.mocked(ApiClient.apiRequest).mock.calls.filter(([, asked]) => asked === path).length;
const tournament = (over: Record<string, unknown>) => ({ entrant_kind: 'team', ...over });

describe('after a taken save', () => {
  it('reads nothing and says nothing before the first save', async () => {
    await open({ [TOURNAMENT]: tournament({ team_rules: [CAP] }), [TEAMS]: MARC_TEAMS });
    expect(readsOf(TOURNAMENT)).toBe(0);
    expect(line()).toBeNull();
  });

  it('names the teams that now break a rule or miss data', async () => {
    await open({ [TOURNAMENT]: tournament({ team_rules: [CAP] }), [TEAMS]: MARC_TEAMS });
    await saveOnce();
    expect(line()).toBe('These teams now break a rule or miss data: Lyon.');
  });

  it('rules []: the Tournament read only, no Teams list read, nothing shown', async () => {
    await open({ [TOURNAMENT]: tournament({ team_rules: [] }), [TEAMS]: MARC_TEAMS });
    await saveOnce();
    expect(readsOf(TOURNAMENT)).toBe(1);
    expect(readsOf(TEAMS)).toBe(0);
    expect(line()).toBeNull();
  });

  it('the header not read yet, the Tournament individual: no Teams list read, nothing shown', async () => {
    await open({ [TOURNAMENT]: { entrant_kind: 'individual', team_rules: [] } }, null);
    await saveOnce();
    expect(readsOf(TEAMS)).toBe(0);
    expect(line()).toBeNull();
  });

  // The anti-goal: a save of an individual Tournament costs no read here, even one that would fail.
  it('the header says individual: no read at all, nothing shown, even when a read would fail', async () => {
    await open({ [TOURNAMENT]: FAILED_READ, [TEAMS]: FAILED_READ }, 'individual');
    await saveOnce();
    await saveOnce();
    expect(readsOf(TOURNAMENT)).toBe(0);
    expect(readsOf(TEAMS)).toBe(0);
    expect(line()).toBeNull();
  });

  it('no team breaks: nothing shown', async () => {
    const fine = [team('Paris', 'accepted'), team('Nantes', 'incomplete')];
    await open({ [TOURNAMENT]: tournament({ team_rules: [CAP] }), [TEAMS]: fine });
    await saveOnce();
    expect(line()).toBeNull();
  });

  it('the Teams read fails: "Team rules not checked", never silence', async () => {
    await open({ [TOURNAMENT]: tournament({ team_rules: [CAP] }), [TEAMS]: FAILED_READ });
    await saveOnce();
    expect(line()).toBe('Team rules not checked: the teams could not be read.');
  });

  it('stored rules that cannot be read: not checked, and no Teams list read', async () => {
    await open({ [TOURNAMENT]: tournament({ team_rules: {} }), [TEAMS]: MARC_TEAMS });
    await saveOnce();
    expect(line()).toBe('Team rules not checked: the teams could not be read.');
    expect(readsOf(TEAMS)).toBe(0);
  });

  it('two saves whose reads answer out of order: the newer one’s names', async () => {
    let release!: () => void;
    const late = new Promise<void>((resolve) => (release = resolve));
    let asked = 0;
    // The first save's read of the teams answers last, with what was true before the second.
    const teams = () => {
      asked += 1;
      return asked === 1
        ? late.then(() => MARC_TEAMS)
        : [team('Lyon', 'accepted'), team('Paris', 'breaks')];
    };
    await open({ [TOURNAMENT]: tournament({ team_rules: [CAP] }), [TEAMS]: teams });
    await saveOnce();
    await saveOnce();
    expect(line()).toBe('These teams now break a rule or miss data: Paris.');
    release();
    await page.settle();
    expect(line()).toBe('These teams now break a rule or miss data: Paris.');
  });
});
