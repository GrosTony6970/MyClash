// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import { PoolMatchesView } from './PoolMatchesView';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
// The live refetch needs a websocket; this list is drawn from one read.
vi.mock('../../../../../src/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => {} }));

const bout = (roundCode: string) => ({
  matchId: roundCode,
  roundCode,
  status: 'scheduled',
  scheduledAt: null,
  redFighterName: 'Ada Lovelace',
  redClubAbbrev: null,
  redRegistrationId: 'reg-ada',
  redSideId: 'reg-ada',
  redColour: null,
  redLogoUrl: null,
  redScore: null,
  blueFighterName: 'Mary Somerville',
  blueClubAbbrev: null,
  blueRegistrationId: 'reg-mary',
  blueSideId: 'reg-mary',
  blueColour: null,
  blueLogoUrl: null,
  blueScore: null,
  winnerRegistrationId: null,
  winnerSideId: null,
  liceName: null,
  liceColorHex: null,
});

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it('finds a bout by its state in the words of the page', async () => {
  const read = {
    tournamentId: 't-1',
    sideColors: { red: 'red', blue: 'blue' },
    timezone: 'Europe/Paris',
    pools: [
      {
        poolId: 'p-1',
        poolName: 'Pool A',
        matches: [bout('LSW-P1-M1'), { ...bout('LSW-P1-M2'), status: 'completed' }],
      },
    ],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve(read) })),
  );
  await act(async () => {
    root.render(
      <I18nProvider locale="fr">
        <PoolMatchesView eventSlug="e" tournamentSlug="t" teams={false} />
      </I18nProvider>,
    );
  });
  const search = container.querySelector<HTMLInputElement>('input[type="search"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      search,
      'termine',
    );
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const rows = [...container.querySelectorAll('tbody tr')].map((row) => row.textContent);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toContain('LSW-P1-M2');
});

it("lists a Pool's bouts by their number, and a bout with no number last", async () => {
  const read = {
    tournamentId: 't-1',
    sideColors: { red: 'red', blue: 'blue' },
    timezone: 'Europe/Paris',
    pools: [
      {
        poolId: 'p-1',
        poolName: 'Pool A',
        matches: ['LSW-P1', 'LSW-P1-M10', 'LSW-P1-M2', 'LSW-P1-M1'].map(bout),
      },
    ],
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve(read) })),
  );

  await act(async () => {
    root.render(
      <I18nProvider locale="en">
        <PoolMatchesView eventSlug="e" tournamentSlug="t" teams={false} />
      </I18nProvider>,
    );
  });

  const drawn = [...container.querySelectorAll('tbody tr')].map(
    (row) => /LSW-P1(?:-M\d+)?/.exec(row.textContent ?? '')?.[0],
  );
  expect(drawn).toEqual(['LSW-P1-M1', 'LSW-P1-M2', 'LSW-P1-M10', 'LSW-P1']);
});
