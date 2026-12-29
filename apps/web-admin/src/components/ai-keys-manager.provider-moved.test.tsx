import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiKeysManager } from '@myclash/ui';

/**
 * Two admins edit one key. Bob moves it to another provider while Alice has its form open: her save
 * is refused, and a second press of the same form would be refused for ever. The new list is shown.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const row = (provider: string) => ({
  id: 'k1',
  label: 'Prod',
  provider,
  model: null,
  keyLast4: '1234',
  monthlyBudgetEur: null,
  spentMtdEur: 0,
  isActive: true,
  updatedAt: 't',
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const t = (key: string) => key;

let host: HTMLDivElement;
let root: Root;
let stored: string;
let refusal: string;

beforeEach(async () => {
  stored = 'openai';
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/models')) {
        return json({ openai: [], anthropic: [], mistral: [], google: [] });
      }
      return init?.method === 'PATCH' ? json({ code: refusal }, 400) : json([row(stored)]);
    }),
  );
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <AiKeysManager apiBase="http://api/keys" modelsUrl="http://api/models" t={t} ns="ai" />,
    ),
  );
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const press = (node: HTMLElement | null | undefined) =>
  act(async () => {
    expect(node).toBeTruthy();
    node!.click();
  });
const dialog = () => document.querySelector('[role="dialog"]');

async function saveAfterBobMoved(code: string) {
  refusal = code;
  await press([...host.querySelectorAll('button')].find((b) => b.textContent === 'ai.keys.edit'));
  stored = 'anthropic';
  await press(document.querySelector<HTMLButtonElement>('button[type="submit"]'));
}

describe('a key that moved to another provider under an open form', () => {
  it('closes the form, shows the new list and says why', async () => {
    await saveAfterBobMoved('ai_key_new_provider_needs_key');
    expect(dialog()).toBeNull();
    expect(host.textContent).toContain('Anthropic');
    expect(host.textContent).toContain('ai.keys.providerMoved');
  });

  it('any other refusal keeps the form and what was typed', async () => {
    await saveAfterBobMoved('database_refused');
    expect(dialog()).not.toBeNull();
    expect(host.textContent).toContain('ai.keys.saveError');
  });
});
