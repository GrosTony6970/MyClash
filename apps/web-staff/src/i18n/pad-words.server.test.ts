import { PassThrough } from 'node:stream';
import { messages } from '@myclash/i18n/staff';
import { useI18n } from '@myclash/next-i18n/client';
import { createElement } from 'react';
import { renderToPipeableStream } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { I18nProvider } from './I18nProvider';

/**
 * The server draws every page with its words in the HTML, so a referee reads it before a script has
 * run; and the HTML names both files of words, which is how the worker keeps them at its install
 * (`staticFilesOf`, `public/sw.js`). Two referees of two languages at once each get their own.
 */
vi.unmock('./pad-words');

const Word = () => createElement('p', null, useI18n().t('common.error'));

function serve(locale: 'en' | 'fr'): Promise<string> {
  const page = createElement(I18nProvider, { locale, children: createElement(Word) });
  return new Promise((resolve, reject) => {
    const out = new PassThrough();
    const parts: string[] = [];
    out.on('data', (part) => parts.push(String(part)));
    out.on('end', () => resolve(parts.join('')));
    const { pipe } = renderToPipeableStream(page, {
      onAllReady: () => void pipe(out),
      onError: reject,
    });
  });
}

it('two languages at once: each page has its own words, and names both files', async () => {
  const [en, fr] = await Promise.all([serve('en'), serve('fr')]);
  expect(en).toContain(`<p>${messages.en.common.error}</p>`);
  expect(fr).toContain(`<p>${messages.fr.common.error}</p>`);
  for (const html of [en, fr]) {
    expect(html.match(/<meta name="pad-words" content="[^"]+\/(?:en|fr)\.json"\/>/g)).toHaveLength(
      2,
    );
  }
  // Only its own is asked for ahead of the scripts.
  expect(fr.match(/<link rel="preload" href="[^"]+"/g)?.join()).toMatch(/\/fr\.json"$/);
  expect(en.match(/<link rel="preload" href="[^"]+"/g)?.join()).toMatch(/\/en\.json"$/);
});
