// @vitest-environment jsdom
/**
 * The console's bell and the side menu's counts (ops dashboard slice 7, operator ruling 1619). Marie's
 * profile claim waited while the bell showed nothing, and a list that could not be read showed 0. A
 * bell with no pill now means that nothing waits.
 */
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as NextI18nClient from '@myclash/next-i18n/client';
import type { MeSession } from '@myclash/api-client';
import { I18nProvider } from '@/i18n/I18nProvider';
import type { BellCounts, NotificationsSummary } from '../hooks/useNotificationsSummary';
import { NotificationBell } from './NotificationBell';
import { SuperAdminShell } from './SuperAdminShell';

const answer = vi.hoisted(() => ({ summary: null as unknown }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/admin',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('@myclash/next-i18n/client', async (importOriginal) => ({
  ...(await importOriginal<typeof NextI18nClient>()),
  LanguageSwitcher: () => null,
}));
vi.mock('../lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('../hooks/useIdentityGate', () => ({
  useIdentityGate: () => ({
    state: {
      status: 'resolved',
      me: {
        type: 'claimed',
        admin: { platformRole: 'super_admin', organizations: [] },
      } as unknown as MeSession,
    },
  }),
}));
vi.mock('../hooks/useNotificationsSummary', () => ({
  useNotificationsSummary: () => answer.summary,
}));

const QUIET: NotificationsSummary = {
  reviewQueue: 0,
  profileClaims: 0,
  penaltyRulesets: 0,
  scoringRulesets: 0,
  safetyReports: 0,
  aiFindings: 0,
  broadcastFailures: 0,
  aiScanCrashes: 0,
  notRead: [],
  total: 0,
};

let root: Root | undefined;
let container: HTMLElement;
afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

async function render(node: ReactNode) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(<I18nProvider locale="en">{node}</I18nProvider>));
}
const label = () => container.querySelector('button')?.getAttribute('aria-label');
const badge = () => container.querySelector('[data-testid="bell-badge"]')?.textContent ?? null;

async function openBell(summary: BellCounts) {
  await render(<NotificationBell summary={summary} />);
  await act(async () => container.querySelector('button')!.click());
  const rows = [...container.querySelectorAll('li')].map((li) => {
    const [label, words] = [...li.querySelectorAll('span')].map((span) => span.textContent);
    return [label, words, li.querySelector('a')?.getAttribute('href') ?? null];
  });
  return { rows, text: container.querySelector('[role="menu"]')!.textContent ?? '' };
}

describe('the bell', () => {
  it('names each source that waits, with its page', async () => {
    const { rows } = await openBell({
      ...QUIET,
      reviewQueue: 1,
      profileClaims: 2,
      penaltyRulesets: 3,
      scoringRulesets: 8,
      safetyReports: 4,
      aiFindings: 5,
      broadcastFailures: 6,
      aiScanCrashes: 7,
      total: 36,
    });
    expect(rows).toEqual([
      ['Review queue', '1', '/admin/review-queue'],
      ['Profile claims', '2', '/admin/global-persons/pending-claims'],
      ['Penalty rulesets to share', '3', '/admin/rulesets/penalty'],
      ['Scoring rulesets to share', '8', '/admin/rulesets/scoring'],
      ['Safety reports', '4', '/admin/fightbook-flags'],
      ['AI findings (high / critical)', '5', '/admin/data-quality'],
      ['Broadcast failures', '6', null],
      ['AI scan crashes', '7', '/admin/data-quality'],
    ]);
    expect(badge()).toBe('9+');
    expect(label()).toBe('Notifications: 36 pending');
  });

  it('is quiet only when every source was read and is 0', async () => {
    const { rows, text } = await openBell(QUIET);
    expect(rows).toEqual([]);
    expect(text).toContain('All clear');
    expect(badge()).toBeNull();
    expect(label()).toBe('Notifications');
  });

  it('shows "?" when nothing waits in what was read, and names what was not', async () => {
    const { rows, text } = await openBell({
      ...QUIET,
      profileClaims: null,
      notRead: ['reviewQueue', 'profileClaims'],
    });
    expect(badge()).toBe('?');
    expect(label()).toBe('Notifications: not read');
    expect(rows).toEqual([
      ['Review queue', '0, incomplete', '/admin/review-queue'],
      ['Profile claims', 'not read', '/admin/global-persons/pending-claims'],
    ]);
    expect(text).not.toContain('All clear');
  });

  it('shows the number when something waits, and still names what was not read', async () => {
    const { rows } = await openBell({
      ...QUIET,
      reviewQueue: 4,
      notRead: ['reviewQueue'],
      total: 4,
    });
    expect(badge()).toBe('4');
    expect(rows).toEqual([['Review queue', '4, incomplete', '/admin/review-queue']]);
  });

  it('does not say "All clear" before any answer came', async () => {
    const { text } = await openBell(null);
    expect(text).toContain('The counts were not read.');
    expect(text).not.toContain('All clear');
    expect(badge()).toBeNull();
  });
});

describe('a first read that failed', () => {
  it('shows "?", never a quiet bell', async () => {
    const { rows, text } = await openBell('not read');
    expect(badge()).toBe('?');
    expect(label()).toBe('Notifications: not read');
    expect(rows).toEqual([]);
    expect(text).toContain('The counts were not read.');
  });
});

describe('the side menu', () => {
  const countOf = (href: string) =>
    container.querySelector(`nav a[href="${href}"] [aria-label$="pending"]`)?.textContent ?? null;

  it('counts the review queue, the profile claims and the safety reports', async () => {
    answer.summary = { ...QUIET, reviewQueue: 1, profileClaims: 2, safetyReports: 12, total: 15 };
    await render(<SuperAdminShell>{null}</SuperAdminShell>);
    expect(countOf('/admin/review-queue')).toBe('1');
    expect(countOf('/admin/global-persons/pending-claims')).toBe('2');
    expect(countOf('/admin/fightbook-flags')).toBe('9+');
    expect(countOf('/admin/clubs')).toBeNull();
  });

  it('shows no count for a list that was not read', async () => {
    answer.summary = { ...QUIET, profileClaims: null, notRead: ['profileClaims'] };
    await render(<SuperAdminShell>{null}</SuperAdminShell>);
    expect(countOf('/admin/global-persons/pending-claims')).toBeNull();
  });
});
