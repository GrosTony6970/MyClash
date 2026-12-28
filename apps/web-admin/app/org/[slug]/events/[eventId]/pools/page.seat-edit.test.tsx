import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { I18nProvider } from '@/i18n/I18nProvider';
import PoolsPage from './page';
import type { PoolSeat } from '@myclash/types/pool-standings';
import { poolsRead } from './pools-read.fixtures';

/**
 * A seat edit that failed, on the Pools page. The API has no transaction there: an edit answered with
 * a server fault may be half done, the Pools read again show its first half (Ada sits in Pool 2, and
 * Pool 1 still has her bouts), and a drop of Ada on her own Pool sends nothing. So the page sends the
 * edit once more by itself, and says what to do when that fails too.
 */

vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  useSearchParams: () => new URLSearchParams(),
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
vi.mock('./_tabs/MatchesTab', () => ({ MatchesTab: () => null }));
vi.mock('./_tabs/StandingsTab', () => ({ StandingsTab: () => null }));
vi.mock('./_tabs/RefereesTab', () => ({ RefereesTab: () => null }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const API_SENTENCE = 'An English sentence from the API.';
const failed = (status: number, code = 'INTERNAL_SERVER_ERROR') => ({
  ok: false,
  kind: 'http',
  status,
  detail: API_SENTENCE,
  code,
  details: null,
  validationErrors: null,
});
const FAULT = failed(500);
const LOST = { ok: false, kind: 'network' };
const DONE = { ok: true, data: {} };

const seatOf = (name: string, kind: PoolSeat['kind']): PoolSeat => ({
  sideId: `side-${name}`,
  kind,
  registrationId: null,
  name,
  personName: null,
  clubLabel: null,
  colour: null,
  logoUrl: null,
  hemaWeightedRating: null,
});

/** Ada and Ben sit in Pool 1, Cleo in Pool 2, Eve in none. The writes are answered by `answer`. */
function serve(answer: () => unknown, kind: PoolSeat['kind'] = 'individual') {
  const seat = (name: string, seed: number) => ({ ...seatOf(name, kind), seed });
  vi.mocked(apiRequest).mockImplementation(
    async (_base: string, path: string, init?: { method?: string }) => {
      if (init?.method) return (await answer()) as never;
      if (path === '/api/v1/events/ev1/tournaments') {
        const row = { id: 't1', name: 'Longsword', entrant_kind: kind, team_rules: [] };
        return { ok: true, data: [row] };
      }
      if (path === '/api/v1/tournaments/t1/pools') {
        const pools = [
          { id: 'p1', name: 'Pool 1', members: [seat('Ada', 1), seat('Ben', 2)] },
          { id: 'p2', name: 'Pool 2', members: [seat('Cleo', 1)] },
        ];
        return { ok: true, data: poolsRead('ph1', pools) };
      }
      if (path === '/api/v1/tournaments/t1/unassigned-fighters') {
        return { ok: true, data: [seatOf('Eve', kind)] };
      }
      if (path === '/api/v1/tournaments/t1/teams') return { ok: true, data: [] };
      if (path === '/api/v1/tournaments/t1/conflict-check') {
        return { ok: true, data: { conflicts: [] } };
      }
      throw new Error(`unexpected request ${path}`);
    },
  );
}

/** The answers in turn; one more call than answers is a failed test. */
function inTurn(...answers: unknown[]) {
  return () => {
    expect(answers, 'a call more than the answers').not.toHaveLength(0);
    return answers.shift();
  };
}

const calls = () => vi.mocked(apiRequest).mock.calls;
const sent = () =>
  calls()
    .filter(([, , init]) => init?.method)
    .map(([, path, init]) => [init!.method, path, init!.body]);
const poolReads = () =>
  calls().filter(([, path]) => path === '/api/v1/tournaments/t1/pools').length;

async function settle() {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(apiRequest).mockReset();
  window.location.hash = '#configure';
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function openPage(locale: 'en' | 'fr' = 'en') {
  await act(async () => {
    root.render(
      <I18nProvider locale={locale}>
        <ToastProvider>
          <PoolsPage />
        </ToastProvider>
      </I18nProvider>,
    );
  });
  await settle();
}

const page = () => document.body.textContent ?? '';
const chip = (name: string) =>
  [...container.querySelectorAll('[draggable]')].find((el) => el.textContent?.includes(name))!;

async function fire(element: Element, type: 'dragstart' | 'drop') {
  await act(async () => {
    element.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));
  });
  await settle();
}

async function drag(name: string, onto: string) {
  await fire(chip(name), 'dragstart');
  await fire(chip(onto), 'drop');
}

async function press(button: Element) {
  await act(async () => (button as HTMLButtonElement).click());
  await settle();
}

const takeOut = (name: string) =>
  press(chip(name).querySelector('button[aria-label="Move to unassigned"]')!);

const MOVE_ADA = ['POST', '/api/v1/pools/p2/members', { registrationId: 'side-Ada' }];
const REMOVE_ADA = ['DELETE', '/api/v1/pools/p1/members/side-Ada', undefined];
const HALF_DONE =
  'This change may be half done. Move the fighter out of their pool, then put them where you want them.';

describe('Pools page: a seat edit that may be half done', () => {
  const EDITS: Array<[string, () => Promise<void>, unknown[]]> = [
    ['a move', () => drag('Ada', 'Cleo'), MOVE_ADA],
    ['a Remove', () => takeOut('Ada'), REMOVE_ADA],
    ['a Remove by a drag', () => drag('Ada', 'Eve'), REMOVE_ADA],
  ];
  const FAULTS: Array<[string, unknown]> = [
    ['a server fault', FAULT],
    ['a lost answer', LOST],
  ];

  describe.each(EDITS)('%s', (_, edit, call) => {
    it.each(FAULTS)('%s: it is sent once more, then the Pools are read', async (__, fault) => {
      serve(inTurn(fault, DONE));
      await openPage();
      const before = poolReads();

      await edit();

      expect(sent()).toEqual([call, call]);
      expect(poolReads()).toBe(before + 1);
      expect(page()).not.toContain(HALF_DONE);
    });

    it('fails twice: it is not sent a third time, and the words say what to do', async () => {
      serve(inTurn(FAULT, FAULT));
      await openPage();
      const before = poolReads();

      await edit();

      expect(sent()).toEqual([call, call]);
      expect(poolReads()).toBe(before + 1);
      expect(page().split(HALF_DONE)).toHaveLength(2);
      expect(page()).not.toContain(API_SENTENCE);
    });

    it.each([400, 403, 404, 409])('a refusal (%i) is final: it is sent once', async (status) => {
      serve(
        inTurn(status === 403 ? { ...failed(403), kind: 'unauthenticated' } : failed(status, 'X')),
      );
      await openPage();

      await edit();

      expect(sent()).toEqual([call]);
      expect(page()).toContain(API_SENTENCE);
    });
  });

  it('two lost answers name the connection, and the half as well', async () => {
    serve(inTurn(LOST, LOST));
    await openPage();

    await drag('Ada', 'Cleo');

    expect(page()).toContain(
      `Could not reach the server. Check your connection and try again. ${HALF_DONE}`,
    );
  });

  it.each([400, 403, 409, 429])('a fault, then a refusal (%i): both are said', async (status) => {
    const refusal =
      status === 403 ? { ...failed(403), kind: 'unauthenticated' } : failed(status, 'X');
    serve(inTurn(FAULT, refusal));
    await openPage();

    await drag('Ada', 'Cleo');

    expect(sent()).toEqual([MOVE_ADA, MOVE_ADA]);
    expect(page()).toContain(status === 429 ? 'Too many requests' : API_SENTENCE);
    expect(page().split(HALF_DONE)).toHaveLength(2);
  });

  it('says it in French, and of a team in a team Tournament', async () => {
    serve(inTurn(FAULT, FAULT, FAULT, FAULT), 'team');
    await openPage('fr');

    await drag('Ada', 'Cleo');

    expect(page()).toContain(
      'Cette modification n’est peut-être faite qu’à moitié. Sortez l’équipe de sa poule, puis remettez-la où vous la voulez.',
    );
  });

  it('the next edit takes the words away', async () => {
    serve(inTurn(FAULT, FAULT, DONE));
    await openPage();
    await drag('Ada', 'Cleo');
    expect(page()).toContain(HALF_DONE);

    await takeOut('Ada');

    expect(page()).not.toContain(HALF_DONE);
  });

  it('a drop on the Pool she sits in sends nothing', async () => {
    serve(inTurn());
    await openPage();

    await drag('Ada', 'Ben');

    expect(sent()).toEqual([]);
  });
});

describe('Pools page: one seat edit at a time', () => {
  /** One chip in a Pool, one in Unassigned. */
  const draggable = () => ['Ben', 'Eve'].map((name) => chip(name).getAttribute('draggable'));

  it.each([
    ['a Pool', 'Cleo'],
    ['Unassigned', 'Eve'],
  ])('a drop on %s while an edit runs sends nothing', async (_, onto) => {
    let end: (answer: unknown) => void = () => undefined;
    serve(() => new Promise((resolve) => (end = resolve)));
    await openPage();
    await takeOut('Ada');
    expect(draggable()).toEqual(['false', 'false']);

    // A drag that began before the edit did.
    await drag('Ben', onto);
    expect(sent()).toEqual([REMOVE_ADA]);

    await act(async () => end(DONE));
    await settle();
    expect(draggable()).toEqual(['true', 'true']);
    await drag('Ben', onto);
    expect(sent()).toHaveLength(2);
    await act(async () => end(DONE));
  });
});

describe('Pools page: a rename that failed', () => {
  it('is said as a rename, and is not sent again', async () => {
    serve(inTurn(FAULT));
    await openPage();
    const button = (label: string) =>
      [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)!;

    await press(button('Pool 1'));
    await press(button('Save'));

    expect(sent()).toEqual([['PATCH', '/api/v1/pools/p1', { name: 'Pool 1' }]]);
    expect(page()).toContain('Could not rename the pool.');
  });
});
