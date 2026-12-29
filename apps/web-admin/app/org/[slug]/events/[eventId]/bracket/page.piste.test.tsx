import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@myclash/ui';
import type * as Ui from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { I18nProvider } from '@/i18n/I18nProvider';
import { type } from '../archived-page.fixtures';
import { UNFOUGHT_BRACKET, bracketReads } from './page.archived.fixtures';
import BracketPage from './page';

/**
 * The piste of a bout, from its window on the bracket page. It has the rules of the schedule board, and
 * its save: a busy piste is refused, a bout that has started stays, and Ctrl+Z on the board undoes it. The
 * page had a door of its own, which looked at nothing.
 */
const captured = vi.hoisted(() => ({ openSlot: null as ((slotId: string) => void) | null }));
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => {}, push: () => {} }),
  useSearchParams: () => new URLSearchParams('tournamentId=t1'),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@/components/organizer-event-context', () => ({
  useOrganizerSelectedEvent: () => ({ events: [{ id: 'ev1', status: 'running' }] }),
}));
vi.mock('@/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => undefined }));
vi.mock('./_tabs/RefereesTab', () => ({ RefereesTab: () => null }));
vi.mock('@myclash/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof Ui>()),
  BracketView: (props: { onOverrideSlot: (slotId: string) => void }) => {
    captured.openSlot = props.onOverrideSlot;
    return null;
  },
  MedalPodium: () => null,
}));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const PLACE = 'POST /api/v1/events/ev1/schedule/placements';
const SLOT = 'PATCH /api/v1/bracket-slots/s1';
const BOUT = 'GET /api/v1/matches/m1';
/** The board moved the bout to 15:00 since the page was read: the page still holds no time. */
const NOW = { id: 'm1', lice_id: 'L1', scheduled_at: '2026-12-19T14:00:00+00:00' };
const failure = (code: string | null, status = 409) => ({
  ...{ ok: false, kind: 'http', status, detail: 'English words of the API', code },
  ...{ details: null, validationErrors: null },
});

let asked: Array<[string, unknown]>;
/** The server: every read of the page, and what each save, or the read of the bout, answers. */
function serve(answers: Record<string, unknown> = {}) {
  asked = [];
  const reads: Record<string, unknown> = {
    ...bracketReads({ t1: UNFOUGHT_BRACKET }),
    '/api/v1/matches/m1': NOW,
  };
  vi.mocked(apiRequest).mockImplementation(
    async (_base: string, path: string, init?: { method?: string; body?: unknown }) => {
      const request = `${init?.method ?? 'GET'} ${path}`;
      if (init?.method || request === BOUT) asked.push([request, init?.body]);
      if (request in answers) return answers[request] as never;
      if (!init?.method && !(path in reads)) throw new Error(`unexpected request ${path}`);
      return { ok: true, data: reads[path] ?? {} } as never;
    },
  );
}

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(apiRequest).mockReset();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function settle() {
  for (let i = 0; i < 5; i++)
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
}
const dialog = () => [...document.body.querySelectorAll<HTMLElement>('[role="dialog"]')].at(-1);
async function press(label: string) {
  const button = [...dialog()!.querySelectorAll('button')].find(
    (each) => each.textContent?.trim() === label,
  );
  await act(async () => button!.click());
  await settle();
}
/** Opens the bout's window, makes these changes in it, and saves. */
async function save(changes: { piste?: string; sideA?: string; referee?: string }) {
  await act(async () =>
    root.render(
      <I18nProvider locale="en">
        <ToastProvider>
          <BracketPage />
        </ToastProvider>
      </I18nProvider>,
    ),
  );
  await settle();
  await act(async () => captured.openSlot!('s1'));
  await settle();
  if (changes.sideA) await press(changes.sideA);
  const [piste, referee] = [...dialog()!.querySelectorAll('select')];
  if (changes.piste !== undefined) await act(async () => type(piste!, changes.piste!));
  if (changes.referee) await act(async () => type(referee!, changes.referee!));
  await press('Save');
}
const placed = (liceId: string | null) => [
  PLACE,
  { placements: [{ matchId: 'm1', liceId, scheduledAt: NOW.scheduled_at, pinned: true }] },
];

describe('the piste of a bout, saved from the bracket page', () => {
  it("goes through the schedule board's save, and keeps the time the bout has now", async () => {
    serve();
    await save({ piste: 'L2' });
    expect(asked).toEqual([[BOUT, undefined], placed('L2')]);
    expect(dialog()).toBeUndefined();
  });

  it('can be taken away', async () => {
    serve();
    await save({ piste: '' });
    expect(asked).toEqual([[BOUT, undefined], placed(null)]);
  });

  it.each([
    ['piste_busy', 'That piste is busy at that time'],
    ['bout_started', 'A bout that has started keeps its piste and its time.'],
  ])('says why it is refused (%s), and leaves the window open', async (code, words) => {
    serve({ [PLACE]: failure(code) });
    await save({ piste: 'L2' });
    expect(dialog()!.textContent).toContain(words);
    expect(dialog()!.textContent).not.toContain('Already saved');
  });

  it('is not saved at a time nobody read', async () => {
    serve({ [BOUT]: failure(null, 500) });
    await save({ piste: 'L2' });
    expect(asked).toEqual([[BOUT, undefined]]);
    expect(dialog()!.querySelector('.text-danger')).not.toBeNull();
  });

  it('refused after the fighters were saved: the window says what was saved', async () => {
    serve({ [PLACE]: failure('piste_busy') });
    await save({ sideA: 'Cy', piste: 'L2', referee: 'p9' });
    expect(asked.map(([request]) => request)).toEqual([SLOT, BOUT, PLACE]);
    expect(dialog()!.textContent).toContain('That piste is busy at that time');
    expect(dialog()!.textContent).toContain('Already saved: the two sides.');
  });

  it('saved before a referee was refused: the window says that too', async () => {
    serve({ 'PUT /api/v1/matches/m1/referee-role-assignments': failure(null, 500) });
    await save({ sideA: 'Cy', piste: 'L2', referee: 'p9' });
    expect(dialog()!.textContent).toContain('Already saved: the two sides, the piste.');
  });
});
