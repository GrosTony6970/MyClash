import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { apiRequest } from '@myclash/api-client';
import { ToastProvider } from '@myclash/ui';
import { I18nProvider } from '@/i18n/I18nProvider';
import { RulesetImportButton } from './RulesetImportButton';

/**
 * A club ruleset file holding a points swap rule with venues scoring (slice 3a, ruling 1288): the
 * server refuses the Import with `swap_points_with_venues`. The toast says it in the reader's
 * language, never in the server's English (hard rule 6).
 */
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const SERVER_ENGLISH = 'A swap rule that counts points cannot be used with venues scoring.';

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

async function importFile(locale: 'en' | 'fr'): Promise<void> {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(apiRequest).mockReset();
  vi.mocked(apiRequest).mockResolvedValue({
    ok: false,
    kind: 'http',
    status: 400,
    detail: SERVER_ENGLISH,
    validationErrors: null,
    code: 'swap_points_with_venues',
    details: null,
  } as Awaited<ReturnType<typeof apiRequest>>);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <I18nProvider locale={locale}>
        <ToastProvider>
          <RulesetImportButton
            endpoint="/api/v1/organizations/o-1/custom-rulesets/import"
            onImported={() => undefined}
          />
        </ToastProvider>
      </I18nProvider>,
    );
  });
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  const file = new File(['{"matchFormatDefaults":{}}'], 'house.json', { type: 'application/json' });
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  await act(async () => input.dispatchEvent(new Event('change', { bubbles: true })));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

describe('the Import of a ruleset the swap check refuses', () => {
  it.each([
    ['en', 'A swap every N points cannot be played on a bout scored in venues.'],
    ['fr', "Un changement tous les N points ne peut pas s'appliquer à un assaut compté en venues."],
  ] as const)('is said in %s, never in the server’s English', async (locale, words) => {
    await importFile(locale);

    expect(vi.mocked(apiRequest)).toHaveBeenCalledTimes(1);
    const text = document.body.textContent ?? '';
    expect(text).toContain(words);
    expect(text).not.toContain(SERVER_ENGLISH);
  });
});
