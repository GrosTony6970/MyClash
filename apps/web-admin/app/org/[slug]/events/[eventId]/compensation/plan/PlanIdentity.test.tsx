import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@myclash/ui';
import { I18nProvider } from '@/i18n/I18nProvider';
import { PlanIdentity } from './PlanIdentity';

/** "Regional" is a club's pay plan. Its name was typed once, when it was made. */
const PLAN = {
  id: 'p-1',
  name: 'Regional',
  description: null,
  publicVisibility: false,
  builtIn: false,
  organizationId: 'org-1',
  roleRates: [],
  tiers: [],
} as unknown as Parameters<typeof PlanIdentity>[0]['plan'];

let root: Root;
let sent: unknown[];
let refuse: boolean;
const onSaved = vi.fn();
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  sent = [];
  refuse = false;
  onSaved.mockClear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as object;
      sent.push([init.method, new URL(url).pathname, body]);
      return new Response(JSON.stringify(refuse ? { status: 500 } : { ...PLAN, ...body }), {
        status: refuse ? 500 : 200,
        headers: { 'content-type': 'application/json' },
      });
    }),
  );
  root = createRoot(document.body.appendChild(document.createElement('div')));
  act(() =>
    root.render(
      <I18nProvider locale="en">
        <ToastProvider>
          <PlanIdentity apiUrl="http://api.test" plan={PLAN} onSaved={onSaved} />
        </ToastProvider>
      </I18nProvider>,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const boxes = () => [...document.body.querySelectorAll('input')];
function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const button = () =>
  [...document.body.querySelectorAll('button')].find((b) => b.textContent === 'Save the plan')!;

describe('the name, the description and the visibility of a pay plan', () => {
  it('are saved together, those that changed', async () => {
    expect(button().disabled).toBe(true);
    type(boxes()[0]!, 'Regional 2027');
    act(() => boxes()[2]!.click());
    await act(async () => button().click());
    const changes = { name: 'Regional 2027', publicVisibility: true };
    expect(sent).toEqual([['PATCH', '/api/v1/compensation-plans/p-1', changes]]);
    expect(onSaved).toHaveBeenCalledWith({ ...PLAN, ...changes });
  });

  it('are not saved without a name, and a refusal keeps what was typed', async () => {
    type(boxes()[0]!, ' ');
    expect(button().disabled).toBe(true);
    refuse = true;
    type(boxes()[0]!, 'National');
    await act(async () => button().click());
    expect(document.body.querySelector('[role="alert"]')!.textContent).toBe(
      'Could not save the plan.',
    );
    expect(boxes()[0]!.value).toBe('National');
    expect(onSaved).not.toHaveBeenCalled();
  });
});
