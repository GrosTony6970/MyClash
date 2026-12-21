/**
 * Auto-assign on the Referees page: Apply names the plan on the screen, so the server writes that one or
 * nothing, and its refusal is said in the reader's language.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import { ToastProvider } from '@myclash/ui';
import RefereesPage from './page';

const { apiRequest } = vi.hoisted(() => ({ apiRequest: vi.fn() }));
vi.mock('@myclash/api-client', async (original) => ({
  ...(await original<object>()),
  apiRequest,
}));
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'lyon', eventId: 'ev1' }),
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));
vi.mock('../_hooks/useEventStatus', () => ({ useEventStatus: () => ({ isReadOnly: false }) }));
vi.mock('@/components/Crumbs', () => ({ OrgCrumb: () => null, EventCrumb: () => null }));

const BOARD = {
  roles: [],
  pools: [],
  unscheduledPools: [],
  candidates: [],
  missingSlots: [],
  locked: false,
  conflicts: [],
  capacityWarnings: [],
  deadEndSlots: [],
};
const PREVIEW = 'referee-assignment-board/preview';
const APPLY = 'referee-assignment-preview/apply';

let container: HTMLDivElement;
let root: Root;
let plan: { key: string; changes: boolean };
let applied: unknown;

async function open(locale: 'en' | 'fr', tab: string) {
  await act(async () => {
    root.render(
      <I18nProvider locale={locale}>
        <ToastProvider>
          <RefereesPage />
        </ToastProvider>
      </I18nProvider>,
    );
  });
  await press(tab);
}
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  plan = { key: 'plan-1', changes: true };
  applied = { ok: true, data: {} };
  apiRequest.mockImplementation(async (_base: string, path: string) => {
    if (path.endsWith(PREVIEW)) return { ok: true, data: { ...BOARD, plan } };
    if (path.endsWith(APPLY)) return applied;
    if (path.endsWith('/referee-assignment-board')) return { ok: true, data: BOARD };
    if (path === '/api/v1/events/ev1')
      return { ok: true, data: { start_date: '2026-12-12', end_date: '2026-12-12' } };
    return { ok: true, data: path.endsWith('/pool-assignment-settings') ? {} : [] };
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  apiRequest.mockReset();
});

const button = (name: string) =>
  [...document.body.querySelectorAll('button')].find((b) => b.textContent === name);
async function press(name: string) {
  await act(async () => button(name)!.click());
}
const applies = () =>
  apiRequest.mock.calls
    .filter(([, path]) => String(path).endsWith(APPLY))
    .map(([, , init]) => init as unknown);

it('Apply names the plan on the screen, and goes once it is saved', async () => {
  await open('en', 'Assignments');
  expect(button('Apply auto assign')).toBeUndefined();
  await press('Preview auto assign');
  await press('Apply auto assign');
  expect(applies()).toEqual([{ method: 'POST', body: { planKey: 'plan-1' } }]);
  expect(button('Apply auto assign')).toBeUndefined();
});

it('a plan that changes nothing says so, and offers no Apply', async () => {
  plan = { key: 'plan-1', changes: false };
  await open('en', 'Assignments');
  await press('Preview auto assign');
  expect(container.textContent).toContain('Auto-assign has nothing to change.');
  expect(button('Apply auto assign')).toBeUndefined();
});

it.each([
  [
    'en',
    'Assignments',
    'Preview auto assign',
    'Apply auto assign',
    'The referees or the bouts changed since this preview. Nothing was saved: preview again.',
  ],
  [
    'fr',
    'Affectations',
    'Lancer le calcul',
    'Appliquer le calcul',
    'Les arbitres ou les matchs ont changé depuis ce calcul. Rien n’a été enregistré : relancez le calcul.',
  ],
] as const)(
  'a plan that moved is refused in words (%s)',
  async (locale, tab, preview, apply, words) => {
    applied = {
      ok: false,
      kind: 'http',
      status: 409,
      code: 'referee_plan_changed',
      detail: 'API',
      details: null,
    };
    await open(locale, tab);
    await press(preview);
    await press(apply);
    expect(container.textContent).toContain(words);
    // The plan stays on the screen, to be looked at again.
    expect(button(apply)).toBeDefined();
  },
);
