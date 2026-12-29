import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiKeyFormDialog, type AiKeyFormValues } from '@myclash/ui';

/**
 * A secret belongs to the company that issued it: with a new provider the form asks for a new key.
 * The dialog lives in `@myclash/ui`, which has no DOM to test in.
 */
const model = (id: string) => ({
  id,
  label: id,
  isDefault: true,
  recommendedForToolUse: false,
  supportsTemperature: false,
});
const MODELS = {
  openai: [model('openai-model')],
  anthropic: [model('anthropic-model')],
  mistral: [],
  google: [],
};
const STORED = {
  label: 'Prod',
  provider: 'openai',
  model: 'openai-model',
  monthlyBudgetEur: null,
  keyLast4: '1234',
} as const;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const onSubmit = vi.fn<(values: AiKeyFormValues) => void>();

beforeEach(() => {
  onSubmit.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root.render(
      <AiKeyFormDialog
        open
        mode="edit"
        models={MODELS}
        ns="ai"
        t={(key) => key}
        initial={STORED}
        onSubmit={onSubmit}
        onCancel={() => {}}
      />,
    ),
  );
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const save = () => document.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const keyBox = () => document.querySelector<HTMLInputElement>('input[type="password"]')!;

function pickProvider(value: string) {
  const select = document.querySelector<HTMLSelectElement>(
    'select[aria-label="ai.keys.fieldProvider"]',
  )!;
  act(() => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function typeKey(value: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      keyBox(),
      value,
    );
    keyBox().dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('editing an AI key', () => {
  it('the same provider may keep its key', () => {
    expect(keyBox().placeholder).toBe('ai.keys.fieldApiKeyKeep');
    expect(save().disabled).toBe(false);
  });

  it('a new provider asks for its own key before Save', () => {
    pickProvider('anthropic');
    expect(keyBox().placeholder).toBe('ai.keys.fieldApiKeyPlaceholder');
    const hint = document.getElementById(keyBox().getAttribute('aria-describedby')!);
    expect(hint?.textContent).toBe('ai.keys.newProviderHint');
    expect(save().disabled).toBe(true);

    typeKey('sk-ant-new-key');
    expect(save().disabled).toBe(false);
    act(() => save().click());
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'anthropic',
        model: 'anthropic-model',
        apiKey: 'sk-ant-new-key',
      }),
    );
  });

  it('back to the first provider, the key may stay again', () => {
    pickProvider('anthropic');
    pickProvider('openai');
    expect(document.body.textContent).not.toContain('ai.keys.newProviderHint');
    expect(save().disabled).toBe(false);
  });
});
