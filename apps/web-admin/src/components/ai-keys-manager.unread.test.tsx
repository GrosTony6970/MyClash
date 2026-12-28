/**
 * The AI keys that could not be read (review of 2026-12-25). The club has a key. The screen said
 * "no key yet" under the error, with "Add key" open: a second key, for the same bill.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiKeysManager } from '@myclash/ui';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEY = {
  ...{ id: 'k1', label: 'Prod', provider: 'openai', model: null, keyLast4: '1234' },
  ...{ monthlyBudgetEur: null, spentMtdEur: 0, isActive: true, updatedAt: 't' },
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const t = (key: string) => key;

let host: HTMLDivElement;
let root: Root;
let keys: () => Response;

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url.endsWith('/models')
        ? json({ openai: [], anthropic: [], mistral: [], google: [] })
        : keys(),
    ),
  );
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const open = () =>
  act(async () =>
    root.render(
      <AiKeysManager apiBase="http://api/keys" modelsUrl="http://api/models" t={t} ns="ai" />,
    ),
  );
const button = (label: string) =>
  [...host.querySelectorAll('button')].find((found) => found.textContent === label);

describe('the AI keys', () => {
  it.each([
    ['a refusal', () => json({}, 500)],
    [
      'no network',
      () => {
        throw new TypeError('Failed to fetch');
      },
    ],
  ])('not read (%s): says so with a Retry, and offers no new key', async (_why, failure) => {
    keys = failure;
    await open();
    expect(host.textContent).toContain('ai.keys.loadError');
    expect(host.textContent).not.toContain('ai.keys.empty');
    expect(button('ai.keys.addKey')!.disabled).toBe(true);

    keys = () => json([KEY]);
    await act(async () => button('actions.retry')!.click());
    expect(host.textContent).toContain('Prod');
    expect(host.textContent).not.toContain('ai.keys.loadError');
    expect(button('ai.keys.addKey')!.disabled).toBe(false);
  });

  it('read, and empty: says that there is none, and offers one', async () => {
    keys = () => json([]);
    await open();
    expect(host.textContent).toContain('ai.keys.empty');
    expect(button('ai.keys.addKey')!.disabled).toBe(false);
  });
});
