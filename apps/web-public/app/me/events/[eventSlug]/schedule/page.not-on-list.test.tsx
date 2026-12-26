// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fetchMe } from '@myclash/api-client';
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import HubSchedulePage from './page';

/**
 * Zoé teaches at the Open and is on no participants list. Her Schedule tab said "could not load", and its
 * Retry failed for ever.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ eventSlug: 'open-2027' }),
  usePathname: () => '/me/events/open-2027/schedule',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  fetchMe: vi.fn(),
}));
vi.mock('../../../../../src/components/me/EventHubChrome', () => ({
  EventHubChrome: ({ children }: { children?: ReactNode }) => children,
  HubLoading: () => null,
  HubNotFound: () => null,
  HubReadFailed: () => null,
}));
vi.mock('../../../../../src/components/me/hooks', () => ({
  useMyEvents: () => ({
    events: [{ event: { id: 'e-1', slug: 'open-2027', timezone: 'UTC', startDate: null } }],
    loading: false,
    error: false,
    signedOut: false,
    retry: () => undefined,
  }),
  useProgramme: () => ({ blocks: [] }),
}));
vi.mock('../../../../../src/components/me/use-my-schedule', () => ({
  useMySchedule: () => ({
    state: 'signedOut',
    schedule: null,
    loading: false,
    retry: () => undefined,
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});
const show = async (type: 'claimed' | 'anonymous') => {
  vi.mocked(fetchMe).mockResolvedValue({ ok: true, data: { type } } as never);
  await act(async () =>
    root.render(
      <I18nProvider locale="en">
        <HubSchedulePage />
      </I18nProvider>,
    ),
  );
};

it('tells an account on no participants list who can add it, and offers no Retry', async () => {
  await show('claimed');
  expect(container.textContent).toBe(
    "Your schedule is not hereYour account is not on this event's participants list. Ask the organiser to add you.",
  );
  expect(container.querySelector('button')).toBeNull();
});

it('sends a login that ended back in, to this tab', async () => {
  await show('anonymous');
  expect(container.textContent).toContain('Your session has ended.');
  expect(container.querySelector('a')!.getAttribute('href')).toContain(
    encodeURIComponent('/me/events/open-2027/schedule'),
  );
});

it('never tells an account to sign in because the question failed', async () => {
  vi.mocked(fetchMe).mockResolvedValue({ ok: false, kind: 'network' } as never);
  await act(async () =>
    root.render(
      <I18nProvider locale="en">
        <HubSchedulePage />
      </I18nProvider>,
    ),
  );
  expect(container.textContent).toContain('We could not load your schedule');
  expect(container.querySelector('button')).not.toBeNull();
});
