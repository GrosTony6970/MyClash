// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { workerReady } from '../lib/phone-alerts';
import { servedCommit } from '../lib/served-commit';
import { WorkerRegistration } from './WorkerRegistration';

/** One place registers the worker, on every page but the TV screens; the alert settings wait for it. */
const at = vi.hoisted(() => ({ path: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => at.path }));
const kept = vi.hoisted(() => ({ at: null as number | null }));
vi.mock('@/lib/kept-pages', () => ({ keptAt: () => kept.at }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
const register = vi.fn(async (_address: string): Promise<unknown> => ({}));
const giveWorkers = (container: object | undefined) =>
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: container });
beforeEach(() => {
  register.mockClear();
  giveWorkers({ register });
  root = createRoot(document.createElement('div'));
});
afterEach(() => {
  act(() => root.unmount());
  delete (navigator as { serviceWorker?: unknown }).serviceWorker;
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const show = (path: string) => {
  at.path = path;
  return act(async () => root.render(<WorkerRegistration version="14f7b056" />));
};

describe('the registration', () => {
  it('asks for the worker of the commit served, once, whatever page comes next', async () => {
    await show('/');
    await show('/e/fal/home');
    expect(register.mock.calls).toEqual([['/sw.js?v=14f7b056']]);
  });

  it.each(['/e/fal/match/m-1/display', '/e/fal/lice/Piste%201/display'])(
    'is not made on the TV screen %s',
    async (path) => {
      await show(path);
      expect(register).not.toHaveBeenCalled();
    },
  );

  it('is not made from a page the phone kept: it names the version of its day', async () => {
    kept.at = 1;
    await show('/');
    expect(register).not.toHaveBeenCalled();
    kept.at = null;
  });

  it('is not asked of a browser that has no workers', async () => {
    delete (navigator as { serviceWorker?: unknown }).serviceWorker;
    await expect(show('/')).resolves.toBeUndefined();
  });

  it('that the browser refuses is said in the console, and breaks nothing', async () => {
    const said = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    register.mockRejectedValueOnce(new Error('refused'));
    await show('/');
    expect(said).toHaveBeenCalledWith('[worker] not registered:', new Error('refused'));
  });
});

describe('the version', () => {
  it.each([
    [{ GIT_COMMIT: '14f7b0561d2a4c56' }, '14f7b056'],
    [{ GIT_COMMIT: 'a"b/c d<e>' }, 'abcde'],
    [{ GIT_COMMIT: '' }, 'unknown'],
    [{}, 'unknown'],
    [{ GIT_COMMIT: '14f7b056', NODE_ENV: 'development' }, 'dev'],
  ])('of %o is %s', (env, version) => {
    expect(servedCommit(env)).toBe(version);
  });
});

describe('the alert settings', () => {
  it('get the registration the layout made', async () => {
    const made = { scope: '/' };
    giveWorkers({ ready: Promise.resolve(made) });
    expect(await workerReady()).toBe(made);
  });

  it('give up after 10 seconds in a browser where none comes', async () => {
    vi.useFakeTimers();
    giveWorkers({ ready: new Promise(() => undefined) });
    const said: unknown[] = [];
    void workerReady().then((answer) => said.push(answer));
    await vi.advanceTimersByTimeAsync(9_999);
    expect(said).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(said).toEqual([null]);
  });
});
