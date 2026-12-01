import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { apiRequest } from '@myclash/api-client';
import { I18nProvider } from '@/i18n/I18nProvider';
import BudgetPage from './page';

/**
 * A saved ceiling whose spend could not be read after it answers the ceiling with no spend
 * (ruling 1155): the spend on screen stays, and the save is said.
 */
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

let root: Root;
let host: HTMLDivElement;
let saved: unknown;

beforeEach(async () => {
  vi.mocked(apiRequest).mockImplementation((async (_api: string, path: string) => ({
    ok: true,
    data: path.endsWith('/budget')
      ? saved
      : { monthlyBudgetEur: 25, spentMtdEur: 3.5, updatedAt: null },
  })) as never);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root.render(
      <I18nProvider locale="en">
        <BudgetPage />
      </I18nProvider>,
    );
  });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function save() {
  const button = [...host.querySelectorAll('button')].at(-1)!;
  await act(async () => {
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

describe('the platform AI budget', () => {
  it.each([
    ['read after the save', 4.25, '€4.2500'],
    ['not read after the save: the one on screen stays', null, '€3.5000'],
  ])('a spend %s', async (_, spentMtdEur, shown) => {
    saved = { monthlyBudgetEur: 25, spentMtdEur, updatedAt: null };
    expect(host.textContent).toContain('€3.5000');

    await save();

    expect(host.textContent).toContain(shown);
    expect(host.textContent).not.toContain('€0.0000');
  });
});
