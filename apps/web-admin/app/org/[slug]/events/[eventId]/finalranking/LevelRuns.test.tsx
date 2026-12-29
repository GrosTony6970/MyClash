import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import type { FinalRankingAnswer, LevelRun } from '@myclash/types';
import { I18nProvider } from '@/i18n/I18nProvider';
import { LevelRuns } from './LevelRuns';

/**
 * Alice and Zoe are exactly level for 1st (operator, 2026-12-27): the page asks who comes first, or
 * whether they share the place, and nobody sees a final ranking before.
 */
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const WAITS: FinalRankingAnswer = {
  decided: false,
  source: null,
  entries: [],
  livePhaseId: null,
  waitsForOrganiser: true,
};
const DECIDED: FinalRankingAnswer = {
  decided: true,
  source: 'pools',
  entries: [],
  livePhaseId: null,
};
const side = (entrantId: string, clubAbbrev: string | null = null) => ({
  entrantId,
  kind: 'individual' as const,
  fighterName: entrantId,
  clubAbbrev,
  colour: null,
});
const RUN: LevelRun = { place: 1, state: 'open', sides: [side('Alice', 'LYO'), side('Zoe')] };
const refusal = (status: number, code: string | null = null) => ({
  ok: false,
  kind: 'http',
  status,
  detail: null,
  code,
  details: null,
  validationErrors: null,
});

let container: HTMLDivElement;
let root: Root;
/** What a save answers. */
let saved: unknown;
/** What the read of the runs answers. */
let runs: unknown;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  saved = { ok: true, data: null };
  runs = { ok: true, data: { runs: [RUN] } };
  vi.mocked(apiRequest).mockReset();
  vi.mocked(apiRequest).mockImplementation(
    async (_base, _path, init) => (init?.method === 'POST' ? saved : runs) as never,
  );
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const onAnswered = vi.fn();
async function draw(answer = WAITS) {
  onAnswered.mockReset();
  await act(async () => {
    root.render(
      <I18nProvider locale="en">
        <ToastProvider>
          <LevelRuns tournamentId="t1" answer={answer} onAnswered={onAnswered} />
        </ToastProvider>
      </I18nProvider>,
    );
  });
}
async function press(label: string) {
  const button = [...container.querySelectorAll('button')].find(
    (each) => each.textContent === label || each.getAttribute('aria-label') === label,
  );
  if (!button) throw new Error(`no button "${label}"`);
  await act(async () => button.click());
}
const posted = () =>
  vi
    .mocked(apiRequest)
    .mock.calls.filter(([, , init]) => init?.method === 'POST')
    .map(([, path, init]) => [path, init?.body]);
const PATH = '/api/v1/tournaments/t1/level-picks';

describe('entrants exactly level in the final ranking', () => {
  it('are asked about, and the order pressed is the one saved', async () => {
    await draw();
    expect(container.textContent).toContain('Level for place 1');
    expect(container.textContent).toContain('nobody sees a final ranking');

    await press('Move Zoe up');
    await press('Save this order');

    expect(posted()).toEqual([[PATH, { kind: 'places', groups: [['Zoe'], ['Alice']] }]]);
    expect(onAnswered).toHaveBeenCalledTimes(1);
  });

  it('share the place on one press', async () => {
    await draw();
    await press('They share place 1');
    expect(posted()).toEqual([[PATH, { kind: 'places', groups: [['Alice', 'Zoe']] }]]);
  });

  it('answered already, show the answer, which can be changed', async () => {
    runs = { ok: true, data: { runs: [{ ...RUN, state: 'shared' }] } };
    await draw(DECIDED);
    expect(container.textContent).toContain('they share the place');
    expect(container.textContent).not.toContain('nobody sees a final ranking');

    await press('Change the answer');
    await press('Save this order');
    expect(posted()).toEqual([[PATH, { kind: 'places', groups: [['Alice'], ['Zoe']] }]]);
  });

  it('are read again when a result changed meanwhile, and the page says so', async () => {
    saved = refusal(409, 'level_run_changed');
    await draw();
    await press('Save this order');
    expect(document.body.textContent).toContain('they are not level any more');
    expect(onAnswered).toHaveBeenCalledTimes(1);
  });

  it('keep their card and say so when the save fails', async () => {
    saved = refusal(500);
    await draw();
    await press('Save this order');
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      'The answer was not saved.',
    );
    expect(onAnswered).not.toHaveBeenCalled();
  });

  it('tell somebody who may not answer who can', async () => {
    runs = refusal(403);
    await draw();
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      'An admin of the club must say',
    );
    expect(container.querySelector('button')).toBeNull();
    // With nothing waiting, no line at all.
    await draw(DECIDED);
    expect(container.querySelector('[role="status"]')).toBeNull();
  });

  it('are not read while bouts are left', async () => {
    await draw({ ...DECIDED, decided: false, source: null });
    expect(vi.mocked(apiRequest)).not.toHaveBeenCalled();
  });
});
