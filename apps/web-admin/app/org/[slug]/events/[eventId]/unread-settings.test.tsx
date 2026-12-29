/**
 * A screen of settings that could not be read (review of 2026-12-25). It drew its form with defaults:
 * switches at their default, "no ceiling", no venue ticked, "select a plan". One Save, and the real
 * settings were gone. So each screen here opens on a failed read; the test presses everything the page
 * left live, and the save of those settings must not be among what was sent. Then Retry brings the form.
 */
import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import AiBudgetPage from '../../../../admin/ai/budget/page';
import BackupsPage from '../../../../admin/backups/page';
import FeatureFlagsPage from '../../../../admin/feature-flags/page';
import OrgAiPage from '../../settings/ai/page';
import { FAILED_READ, openEventPage, ORG_READ, type OpenedPage } from './archived-page.fixtures';
import CompensationPage from './compensation/page';
import { StaffingTab } from './referees/_components/StaffingTab';

vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/',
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

const EVENT = { '/api/v1/events/ev1': { id: 'ev1', name: 'Open', status: 'published' } };
const SLOT = { index: 1, displayName: null, allowedSkillIds: ['arbitre_declarant'] };
const CLUB_AI = '/api/v1/organizations/org-1/ai-settings';
const NO_USAGE = {
  total: { calls: 0, costEur: 0, inputTokens: 0, outputTokens: 0 },
  ...{ byDay: [], byFeature: [], byModel: [], byProvider: [], truncated: false },
};

interface Screen {
  name: string;
  page: ReactNode;
  /** The read that fails, and its true answer. */
  read: string;
  answer: unknown;
  others?: Record<string, unknown>;
  /** The save that would write the defaults over it. */
  save: RegExp;
  /** Something only the true form shows. */
  shows: () => boolean;
}

const box = (value: string) =>
  [...document.querySelectorAll<HTMLInputElement>('input')].some((input) => input.value === value);

const SCREENS: Screen[] = [
  {
    name: 'the platform AI budget',
    page: <AiBudgetPage />,
    read: '/api/v1/admin/ai-settings',
    answer: { monthlyBudgetEur: 25, spentMtdEur: 3.5, updatedAt: null },
    save: /^PATCH .*ai-settings/,
    shows: () => box('25'),
  },
  {
    name: 'the AI settings of a club',
    page: <OrgAiPage />,
    read: CLUB_AI,
    answer: {
      ...{ hasKey: true, monthlyBudgetEur: 40, updatedAt: null },
      ...{ aiFeaturesDisabled: true, organizerChatDisabled: false },
    },
    others: {
      [ORG_READ]: { id: 'org-1', name: 'Club' },
      '/api/v1/organizations/org-1/ai-usage/summary': NO_USAGE,
      '/api/v1/organizations/org-1/ai-keys': [],
      '/api/v1/ai/models': [],
    },
    save: /^PATCH .*ai-settings/,
    shows: () => box('40'),
  },
  {
    name: 'the switches of the platform',
    page: <FeatureFlagsPage />,
    read: '/api/v1/admin/feature-flags',
    answer: [
      {
        ...{ key: 'maintenance_banner', enabled: true, description: null, updated_at: null },
        payloadJson: { message: 'Back at noon', severity: 'warning' },
      },
    ],
    save: /^PUT .*feature-flags/,
    shows: () => document.body.innerHTML.includes('Back at noon'),
  },
  {
    name: 'the schedule of the backups',
    page: <BackupsPage />,
    read: '/api/v1/admin/backups/schedule',
    answer: {
      ...{ enabled: true, frequency: 'daily', hourUtc: 5, minuteUtc: 17, dayOfWeek: 1 },
      ...{ dayOfMonth: 1, retentionCountLocal: 33, retentionCountCloud: 60, nextRunAt: null },
    },
    others: {
      '/api/v1/admin/backups/status': {
        ...{ cloudConfigured: false, lastBackup: null, runningOperation: null },
      },
      '/api/v1/admin/backups': { generatedAt: '', cloudRead: 'off', backups: [] },
    },
    save: /^(PUT|PATCH) .*schedule/,
    shows: () => box('33'),
  },
  {
    name: 'the pay plan of an Event',
    page: <CompensationPage />,
    read: '/api/v1/events/ev1/compensation/settings',
    answer: {
      ...{ planId: 'plan-1', planName: 'Club rates' },
      ...{ maxCompensationAmount: 80, minCompensationAmount: null },
    },
    others: {
      ...EVENT,
      '/api/v1/compensation-plans': [
        { id: 'plan-1', name: 'Club rates' },
        { id: 'plan-2', name: 'League rates' },
      ],
      '/api/v1/events/ev1/referee-skills': [],
      '/api/v1/events/ev1/compensation/report': {
        ...{ planId: 'plan-1', planName: 'Club rates', maxCap: 80, minFloor: null },
        ...{ grandTotal: 0, referees: [] },
      },
    },
    save: /^PUT .*compensation\/settings/,
    shows: () => box('80'),
  },
  {
    name: 'the crews of an Event',
    page: <StaffingTab eventId="ev1" apiUrl="http://api.test" skills={[]} isReadOnly={false} />,
    read: '/api/v1/events/ev1/slot-config',
    answer: {
      ...{ pool: [SLOT], bracket: [SLOT], finals: [SLOT], swiss: [SLOT] },
      ...{ inheritsEventDefault: false, isHardCodedFloor: false },
    },
    others: { '/api/v1/events/ev1/tournaments': [] },
    save: /^PUT .*slot-config/,
    shows: () => document.body.textContent!.includes('Save changes'),
  },
];

let opened: OpenedPage | null = null;
afterEach(() => {
  opened?.unmount();
  opened = null;
});

const retry = () =>
  [...document.querySelectorAll('button')].find((button) => button.textContent === 'Retry');

describe.each(SCREENS)('$name, not read', ({ page, read, answer, others, save, shows }) => {
  it('sends no save, whatever is pressed', async () => {
    opened = await openEventPage(page, { ...others, [read]: FAILED_READ });
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    await opened.pressEverything(2);
    expect(opened.writes().filter((write) => save.test(write))).toEqual([]);
  });

  it('shows the true settings once Retry reads them', async () => {
    let down = true;
    const answers = { ...others, [read]: () => (down ? FAILED_READ : answer) };
    opened = await openEventPage(page, answers);
    expect(shows()).toBe(false);
    down = false;
    await act(async () => retry()!.click());
    await opened.settle();
    expect(shows()).toBe(true);
    expect(retry()).toBeUndefined();
  });

  it('shows them at once when the read works', async () => {
    opened = await openEventPage(page, { ...others, [read]: answer });
    expect(shows()).toBe(true);
    expect(retry()).toBeUndefined();
  });
});
