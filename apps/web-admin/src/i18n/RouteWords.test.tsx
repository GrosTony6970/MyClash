import { PassThrough } from 'node:stream';
import { renderToPipeableStream } from 'react-dom/server';
import { useI18n } from '@myclash/next-i18n/client';
import { expect, it, vi } from 'vitest';

/**
 * The server draws the pages of all its readers with one copy of the words (ruling 1085): Léa reads
 * in French and Tom in English at the same moment, with the real word files. Each gets their own
 * language, and every word is in the HTML, so nobody waits for a script to read the page.
 */
vi.unmock('./loaded-words');
vi.mock('next/navigation', () => ({
  usePathname: () => '/org/lyon/events/ev-1/swiss',
  useRouter: () => ({ refresh: () => undefined }),
}));

function Title() {
  const { t } = useI18n();
  return (
    <h1>
      {t('organizer.swiss.page.title')}|{t('common.error')}
    </h1>
  );
}

async function serve(locale: 'en' | 'fr'): Promise<string> {
  const { RouteWords } = await import('./RouteWords');
  const chunks: string[] = [];
  const out = new PassThrough();
  out.on('data', (chunk) => chunks.push(String(chunk)));
  await new Promise<void>((resolve, reject) => {
    out.on('end', resolve);
    const { pipe } = renderToPipeableStream(
      <RouteWords locale={locale}>
        <Title />
      </RouteWords>,
      { onAllReady: () => void pipe(out), onError: reject },
    );
  });
  return chunks.join('').replaceAll('<!-- -->', '');
}

it('two readers of two languages at once each get their own words', async () => {
  const { messages } = await import('@myclash/i18n');
  const [french, english] = await Promise.all([serve('fr'), serve('en')]);
  const title = (locale: 'en' | 'fr') =>
    `<h1>${messages[locale].organizer.swiss.page.title}|${messages[locale].common.error}</h1>`;
  expect(french).toBe(title('fr'));
  expect(english).toBe(title('en'));
  expect(title('fr')).not.toBe(title('en'));
});
