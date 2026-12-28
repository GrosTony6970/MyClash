/**
 * The three rules that had no test: a literal locale, a raw palette colour, the server's own address in
 * the browser. A clean tree says nothing of a rule that no longer fires, so each is shown firing on the
 * shape it was written for, and on the one it had missed (review of 2026-12-25).
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';

import { ESLint, RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';

import noLiteralLocale from './no-literal-locale.mjs';
import noRawPaletteColor from './no-raw-palette-color.mjs';
import noServerApiUrlLeak from './no-server-api-url-leak.mjs';

const ruleTester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: { ecmaFeatures: { jsx: true }, ecmaVersion: 'latest', sourceType: 'module' },
  },
});
const failing = (messageId, codes) => codes.map((code) => ({ code, errors: [{ messageId }] }));

test('a literal locale is refused in every formatter', () => {
  ruleTester.run('no-literal-locale', noLiteralLocale, {
    valid: [
      'new Intl.NumberFormat(localeToBcp47(locale)).format(n);',
      "new Intl.Collator('fr').compare(a, b);",
      "a.localeCompare(b, 'fr');",
      "// locale-exempt: a file name\nd.toLocaleDateString(/* locale-exempt */ 'en-GB');",
    ],
    invalid: failing('literalLocale', [
      "d.toLocaleDateString('fr-FR');",
      "new Intl.DateTimeFormat('en-GB').format(d);",
      "formatInZone(iso, tz, opts, 'fr-FR');",
      // The dashboard's numbers: French for an English reader.
      "new Intl.NumberFormat('fr-FR').format(n);",
      "new Intl.ListFormat('en').format(names);",
    ]),
  });
});

test('a raw palette colour is refused on every side', () => {
  ruleTester.run('no-raw-palette-color', noRawPaletteColor, {
    valid: [
      "const c = 'border-t-2 border-t-border bg-surface';",
      "// raw-color-exempt: a card is yellow everywhere\nconst c = 'bg-yellow-400';",
      "const id = 'my-border-t-red-500-thing';",
    ],
    invalid: failing('rawColor', [
      "const c = 'bg-slate-800';",
      "const c = 'hover:text-red-600';",
      "const c = 'border-t-2 border-t-amber-400';",
      "const c = 'md:border-x-slate-200';",
      "const c = 'placeholder-gray-400';",
    ]),
  });
});

test('the internal address never reaches the page, nor one built from it', () => {
  const from = "import { getServerApiUrl } from '@/lib/api-url';\n";
  ruleTester.run('no-server-api-url-leak', noServerApiUrlLeak, {
    valid: [
      `${from}const api = getServerApiUrl(); const res = await fetch(\`\${api}/x\`); const page = <p>{res.status}</p>;`,
      "import { getPublicApiUrl } from '@/lib/api-url';\nconst page = <a href={`${getPublicApiUrl()}/x`} />;",
    ],
    invalid: [
      ...failing('clientImport', [`'use client';\n${from}`]),
      ...failing('jsxLeak', [
        `${from}const page = <Client apiUrl={getServerApiUrl()} />;`,
        `${from}const api = getServerApiUrl(); const page = <Client apiUrl={api} />;`,
        `${from}const api = getServerApiUrl(); const href = \`\${api}/file.csv\`; const page = <a href={href} />;`,
        `${from}const href = getServerApiUrl() + '/file.csv'; const page = <a href={href} />;`,
      ]),
    ],
  });
});

test('they are switched on where they belong', async () => {
  const places = {
    'apps/web-admin': ['no-literal-locale'],
    'apps/web-public': ['no-literal-locale', 'no-server-api-url-leak'],
    'apps/web-staff': ['no-literal-locale', 'no-raw-palette-color'],
    'packages/ui': ['no-raw-palette-color'],
  };
  for (const [place, rules] of Object.entries(places)) {
    const cwd = path.resolve(import.meta.dirname, '..', place);
    const config = await new ESLint({ cwd }).calculateConfigForFile(path.join(cwd, 'src/page.tsx'));
    for (const rule of rules)
      assert.deepEqual(config.rules[`myclash/${rule}`]?.[0], 2, `${place}: ${rule}`);
  }
});
