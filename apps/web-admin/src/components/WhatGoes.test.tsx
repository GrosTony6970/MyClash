import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { I18nProvider } from '@/i18n/I18nProvider';
import { WhatGoes } from './WhatGoes';

vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

let box: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  box = document.createElement('div');
  document.body.append(box);
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});
async function draw(answer: unknown, phaseId?: string | null) {
  vi.mocked(apiRequest).mockResolvedValue(answer as never);
  await act(async () =>
    root.render(
      <I18nProvider locale="en">
        <WhatGoes tournamentId="t1" phaseId={phaseId} />
      </I18nProvider>,
    ),
  );
}

it('asks for the phase of the question, and says only what there is', async () => {
  const counts = { entries: 0, pools: 0, bouts: 12, timedBouts: 0, duties: 6 };
  await draw({ ok: true, data: counts }, 'ph1');
  expect(vi.mocked(apiRequest).mock.lastCall?.[1]).toBe(
    '/api/v1/tournaments/t1/removal-counts?phaseId=ph1',
  );
  expect([...box.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
    'Bouts: 12, with a time: 0',
    'Referee assignments: 6',
  ]);
});

it('counts nothing while the phase is not known: the whole Tournament is not what goes', async () => {
  vi.mocked(apiRequest).mockClear();
  await draw({ ok: true, data: { entries: 48 } }, null);
  expect(apiRequest).not.toHaveBeenCalled();
  expect(box.textContent).toBe('');
});

it('says that it could not count: nothing said would read as nothing lost', async () => {
  await draw({ ok: false, kind: 'network' });
  expect(box.textContent).toBe('We could not count what goes with it.');
});
