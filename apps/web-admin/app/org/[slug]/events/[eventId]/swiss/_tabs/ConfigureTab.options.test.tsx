/**
 * Every option of the Swiss settings says what it does, in the page and not on a hover: a tablet has
 * none (ruling 1071).
 */
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getMessages } from '@myclash/i18n';
import { SWISS_TIEBREAK_KEYS } from '@myclash/rules';
import { ToastProvider } from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { I18nProvider } from '@/i18n/I18nProvider';
import type { SwissAdminView, UseSwissAdmin } from '../useSwissAdmin';
import { ConfigureTab } from './ConfigureTab';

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

const VIEW: SwissAdminView = {
  phaseId: null,
  config: {
    roundCount: 5,
    seedingStrategy: 'random',
    pairingMethod: 'fold',
    grouping: { kind: 'points' },
    rankBy: 'swissPts',
    points: { win: 3, draw: 1, loss: 0, bye: 3 },
    tiebreakChain: ['headToHead', 'buchholz'],
    finalized: null,
  },
  registeredCount: 8,
  ratingCoverage: null,
  recommendedRoundCount: 5,
  entrants: [],
  rounds: [],
};

let container: HTMLDivElement;
let root: Root;

async function draw(locale: 'en' | 'fr') {
  const swiss: UseSwissAdmin = {
    view: VIEW,
    loading: false,
    error: null,
    setError: () => undefined,
    reload: (async () => undefined) as () => Promise<void>,
    nameOf: () => '',
  };
  await act(async () => {
    root.render(
      <I18nProvider locale={locale}>
        <ToastProvider>
          <ConfigureTab
            tournamentId="t-1"
            swiss={swiss}
            isReadOnly={false}
            slug="org"
            eventId="ev1"
          />
        </ToastProvider>
      </I18nProvider>,
    );
  });
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(apiRequest).mockResolvedValue({ ok: true, data: { rows: [] } } as never);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const rows = () => [...container.querySelectorAll('li')].map((li) => li.textContent ?? '');
const button = (name: string) =>
  container.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;

it.each(['en', 'fr'] as const)(
  'each tiebreak, chosen or not, has its name and its own sentence (%s)',
  async (locale) => {
    await draw(locale);
    const { tiebreak, tiebreakHint } = getMessages(locale).organizer.swiss;
    const shown = rows();
    expect(shown).toHaveLength(SWISS_TIEBREAK_KEYS.length);
    for (const key of SWISS_TIEBREAK_KEYS)
      expect(shown.filter((row) => row.includes(tiebreak[key] + tiebreakHint[key]))).toHaveLength(
        1,
      );
    expect(new Set(Object.values(tiebreakHint)).size).toBe(SWISS_TIEBREAK_KEYS.length);
  },
);

it('a chosen one keeps its place in the order; Add names what it adds and puts it last', async () => {
  await draw('en');
  expect(rows().slice(0, 3)).toEqual([
    expect.stringMatching(/^1\.Head to head/),
    expect.stringMatching(/^2\.Buchholz/),
    expect.stringMatching(/^Buchholz -1/),
  ]);
  await act(async () => button('Add Wins').click());
  expect(rows()[2]).toContain('3.WinsHow many bouts this fighter won.');
  expect(button('Add Wins')).toBeNull();
});

it('the pairing says what the chosen method does, and each number of points what it is for', async () => {
  await draw('en');
  expect(container.textContent).toContain('the 1st meets the 5th, the 2nd meets the 6th');
  const select = [...container.querySelectorAll('select')].find((s) => s.value === 'fold')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(
      select,
      'adjacent',
    );
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(container.textContent).toContain('the 1st meets the 2nd, the 3rd meets the 4th');
  expect(container.textContent).not.toContain('the 1st meets the 5th');
  const labels = [...container.querySelectorAll('label')].map((label) => label.textContent);
  expect(labels).toContain('WinFor each bout won.');
  expect(labels).toContain('DrawFor each bout that nobody won.');
  expect(labels).toContain(
    'LossFor each bout lost. A bout stopped by too many doubles is a loss for both.',
  );
  expect(labels).toContain(
    'ByeFor a round without an opponent, when the number of fighters is odd.',
  );
});
