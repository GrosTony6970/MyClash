// @vitest-environment jsdom
/**
 * The hall's wifi hangs: a request is sent, and nothing ever answers. The volunteer pressed Pass, and
 * the row of that weapon said "Saving…" until the tablet was loaded again. A scan did the same: that
 * pass was refused in silence from then on.
 */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import GearPage from '../../app/gear/page';
import { I18nProvider } from '../i18n/I18nProvider';
import { failureFromError } from '@myclash/api-client';
import { inTime } from './desk-call';
import { classifyScanFailure } from './scan/scan-result';
import { useDesk } from './useDesk';
import { useMatchGear } from './useMatchGear';

vi.mock('../components/EventBanner', () => ({ EventBanner: () => null }));

const LEA = {
  person: { personId: 'p-1', givenName: 'Léa', familyName: 'Probe', clubName: null },
  weapons: [{ weaponId: 'w-1', weaponName: 'Rapier', result: null, reason: null, checkedAt: null }],
};
const PASSED = { ...LEA, weapons: [{ ...LEA.weapons[0], result: 'pass' }] };

/** One answer per request, in order; `never` is the wifi that hangs. */
let answers: Array<unknown>;
const never = Symbol('never');
const fetchFn = vi.fn((_url: string, init?: RequestInit) => {
  const answer = answers.shift();
  if (answer !== never) return Promise.resolve(Response.json(answer ?? {}));
  return new Promise<Response>((_, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('over', 'AbortError')));
  });
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  vi.stubGlobal('fetch', fetchFn);
  fetchFn.mockClear();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const after = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const said = () => host.textContent ?? '';
const button = (name: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === name)!;
async function openGear() {
  await act(async () =>
    root.render(createElement(I18nProvider, { locale: 'en', children: createElement(GearPage) })),
  );
  await after(0);
}

describe('the gear table over a wifi that hangs', () => {
  it('gives the row back with the reason, and the second press is recorded', async () => {
    answers = [{ entries: [LEA], truncated: false }, never];
    await openGear();
    await act(async () => button('Pass').click());
    expect(said()).toContain('Saving');
    expect(button('Pass').disabled).toBe(true);

    await after(10_000);
    // On the row itself: the list is longer than the screen.
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not reach');
    expect(said()).not.toContain('Saving');
    expect(button('Pass').disabled).toBe(false);

    answers = [{}, { entries: [PASSED], truncated: false }];
    await act(async () => button('Pass').click());
    await after(0);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(said()).toContain('Re-check');
  });

  it('shows a recorded result when only the list after it hangs', async () => {
    answers = [{ entries: [LEA], truncated: false }, {}, never];
    await openGear();
    await act(async () => button('Pass').click());
    await after(20_000);
    expect(said()).toContain('Re-check');
    expect(host.querySelector('button')).not.toBeNull();
    expect(button('Retry')).toBeDefined();
  });

  it('says that the list did not come, with a Retry', async () => {
    answers = [never];
    await openGear();
    expect(said()).toContain('Loading');
    await after(20_000);
    expect(said()).not.toContain('Loading');
    expect(button('Retry')).toBeDefined();
  });
});

describe('the scan lane over a wifi that hangs', () => {
  type Desk = ReturnType<typeof useDesk>;
  it('ends the scan and the undo, and never says that they were not saved', async () => {
    let desk: Desk | undefined;
    const Probe = () => {
      desk = useDesk();
      return null;
    };
    answers = [{ entries: [], truncated: false }, never, never];
    await act(async () => root.render(createElement(Probe)));
    const scan = desk!.redeemPass('token').catch((err: unknown) => err);
    const undo = desk!.undoScan('p-1').catch((err: unknown) => err);
    await after(10_000);

    // "That scan failed. Try again.", not "Offline — that scan was not saved.": it may have landed.
    expect(classifyScanFailure(await scan)).toBe('failed');
    expect(failureFromError(await undo)).toEqual({ kind: 'network' });
  });
});

it('the gear line of a bout stops asking too', async () => {
  const Probe = () => {
    useMatchGear('m-1');
    return null;
  };
  answers = [never];
  await act(async () => root.render(createElement(Probe)));
  await after(10_000);
  expect(fetchFn.mock.calls[0]![1]?.signal?.aborted).toBe(true);
});

it('an answer in time is handed over, with nothing in it too', async () => {
  await expect(inTime(async () => undefined)).resolves.toBeUndefined();
  await expect(inTime(() => Promise.reject(new Error('refused')))).rejects.toThrow('refused');
  expect(vi.getTimerCount()).toBe(0);
});

it('an old failure does not follow the volunteer into the reason box of another answer', async () => {
  answers = [{ entries: [LEA], truncated: false }, never];
  await openGear();
  await act(async () => button('Pass').click());
  await after(10_000);
  expect(host.querySelector('[role="alert"]')).not.toBeNull();
  await act(async () => button('Conditional').click());
  expect(host.querySelector('textarea')).not.toBeNull();
  expect(host.querySelector('[role="alert"]')).toBeNull();
});
