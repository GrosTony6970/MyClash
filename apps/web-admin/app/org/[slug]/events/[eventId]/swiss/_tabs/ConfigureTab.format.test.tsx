import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { en, fr } from '@myclash/i18n';
import { I18nProvider } from '@/i18n/I18nProvider';
import type { SwissAdminView, UseSwissAdmin } from '../useSwissAdmin';
import { ConfigureTab } from './ConfigureTab';

/**
 * A Swiss phase the Tournament's format does not run (S3, Task 9): the API refuses the generation
 * with `phase_not_in_format`. The tab says it in the reader's language, with the Format tab that
 * adds Swiss to the format, in both shapes the refusal arrives in.
 */

vi.mock('next/navigation', () => ({ useParams: () => ({ slug: 'org', eventId: 'ev1' }) }));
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

const API_SENTENCE = "This Tournament's format has no swiss phase: add it to the format first.";

/** A Tournament with no Swiss phase yet: the Generate button is live. */
const VIEW: SwissAdminView = {
  phaseId: null,
  config: null,
  registeredCount: 8,
  ratingCoverage: null,
  recommendedRoundCount: 3,
  entrants: [],
  rounds: [],
};

let container: HTMLDivElement;
let root: Root;

async function settle() {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function openTab(
  locale: 'en' | 'fr',
  details: Record<string, unknown>,
  tournamentId = 't-1',
) {
  vi.mocked(apiRequest).mockImplementation(async () => ({
    ok: false,
    kind: 'http',
    status: 409,
    detail: API_SENTENCE,
    code: 'CONFLICT',
    details,
    validationErrors: null,
  }));
  const swiss: UseSwissAdmin = {
    view: VIEW,
    loading: false,
    error: null,
    setError: () => undefined,
    reload: async () => undefined,
    nameOf: () => '',
  };
  await act(async () => {
    root.render(
      <I18nProvider locale={locale}>
        <ToastProvider>
          <ConfigureTab
            tournamentId={tournamentId}
            swiss={swiss}
            isReadOnly={false}
            slug="org"
            eventId="ev1"
          />
        </ToastProvider>
      </I18nProvider>,
    );
  });
  await settle();
}

async function tap(label: string) {
  const button = [...document.body.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  expect(button, `no button named ${label}`).toBeDefined();
  await act(async () => button!.click());
  await settle();
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(apiRequest).mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = '';
});

const formatLink = () =>
  [...document.body.querySelectorAll('a')].find((a) => a.getAttribute('href')?.endsWith('#format'));

describe('the Swiss Configure tab: a format without Swiss', () => {
  it.each([
    ['en', en, { reason: 'phase_not_in_format', phase: 'swiss' }],
    ['fr', fr, { reason: 'phase_not_in_format' }],
  ] as const)('is said with the Format tab (%s)', async (locale, messages, details) => {
    await openTab(locale, details);

    await tap(messages.organizer.swiss.configure.generate);

    expect(document.body.textContent).toContain(
      messages.organizer.tournaments.formatCards.notInFormat.swiss,
    );
    expect(document.body.textContent).not.toContain(API_SENTENCE);
    expect(formatLink()?.getAttribute('href')).toBe(
      '/org/org/events/ev1/tournaments/t-1/settings#format',
    );
  });

  // The review of S3: the refusal is the Tournament's it was said of.
  it('another Tournament chosen shows nothing of it', async () => {
    await openTab('en', { reason: 'phase_not_in_format', phase: 'swiss' });
    await tap(en.organizer.swiss.configure.generate);
    expect(formatLink()).toBeDefined();

    await openTab('en', { reason: 'phase_not_in_format', phase: 'swiss' }, 't-2');
    expect(formatLink()).toBeUndefined();
  });
});
