/**
 * Weighs the words a page of the pad loads, for `check-bundle-budgets.mjs`.
 *
 * They are one JSON file per language (`apps/web-staff/src/i18n/pad-words.ts`), in `static/media`, and
 * no manifest of Next says that a page loads one. A budget that read the manifests alone would go down
 * by the whole dictionary and never look at a word again. A page pays the file of its language, so the
 * heavier one is added to the page load.
 *
 * It refuses a build where a language has no file, or two: it would weigh nothing, or guess.
 */
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { gzipSync } from 'node:zlib';

import { walkAllFiles } from './repo-scan.mjs';

export function weighPadWords({ name, mediaDir }) {
  const files = walkAllFiles(mediaDir, { missingRoot: 'empty' });
  const failures = [];
  const weights = ['en', 'fr'].flatMap((locale) => {
    const own = files.filter((file) =>
      new RegExp(`^${locale}\\.[\\w-]+\\.json$`).test(basename(file)),
    );
    if (own.length !== 1) {
      failures.push(
        `${name}: ${own.length} files of the words in "${locale}", where a build has one. ` +
          'PAD_WORD_FILES in apps/web-staff/src/i18n/pad-words.ts names them.',
      );
    }
    return own.map((file) => ({ locale, bytes: gzipSync(readFileSync(file)).byteLength }));
  });
  if (failures.length > 0) return { failures };
  const core = weights.reduce((a, b) => (b.bytes > a.bytes ? b : a));
  const all = weights.map(({ locale, bytes }) => `${locale} ${bytes}`).join(', ');
  return {
    failures,
    core,
    logs: [`${name}: the words of a page, one language: ${all} bytes gzip.`],
  };
}
